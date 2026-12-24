// The compute kernel: runs the small BERT encoder over one text and returns its vector.
// Built with native/build.mjs. No libc, no imports. Scratch space is static, the model lives after it on the heap.

#include <stdint.h>
#include <wasm_simd128.h>

#define EXPORT(name) __attribute__((export_name(#name)))
#define PANEL 16
#define HIDDEN 384
#define INNER 1536
#define HEADS 12
#define HEAD (HIDDEN / HEADS)
#define MAX_TOKENS 512
#define CHUNK 32

typedef struct {
  const int8_t *weight;
  const float *scale;
  const float *bias;
} Matrix;

typedef struct {
  const float *weight;
  const float *bias;
} Norm;

typedef struct {
  Matrix query, key, value, mix, up, down;
  Norm norm1, norm2;
} Layer;

typedef struct {
  const int8_t *words;
  const float *word_scale;
  const float *positions;
  Norm norm;
  Matrix out;
  uint32_t outputs;
  uint32_t layers;
  Layer layer[];
} Model;

extern unsigned char __heap_base;

static float hidden[MAX_TOKENS * HIDDEN] __attribute__((aligned(16)));
static float queries[MAX_TOKENS * HIDDEN] __attribute__((aligned(16)));
static float keys[MAX_TOKENS * HIDDEN] __attribute__((aligned(16)));
static float values[MAX_TOKENS * HIDDEN] __attribute__((aligned(16)));
static float mixed[MAX_TOKENS * HIDDEN] __attribute__((aligned(16)));
static float scores[MAX_TOKENS * MAX_TOKENS] __attribute__((aligned(16)));
static float packed[MAX_TOKENS * HEAD] __attribute__((aligned(16)));
static float inner[CHUNK * INNER] __attribute__((aligned(16)));
static float weights1[HIDDEN * INNER] __attribute__((aligned(16)));
static float weights2[HIDDEN * INNER] __attribute__((aligned(16)));

EXPORT(heap_base) uint32_t heap_base(void) { return (uint32_t)&__heap_base; }

#ifdef RELAXED
#define MADD(a, b, c) wasm_f32x4_relaxed_madd(a, b, c)
#else
#define MADD(a, b, c) wasm_f32x4_add(wasm_f32x4_mul(a, b), c)
#endif

// 8-bit weights to floats, times the scale of their output.
static void expand(const Matrix *m, int outputs, int inputs, float *to) {
  const int8_t *from = m->weight;
  for (int p = 0; p < outputs; p += PANEL) {
    v128_t s0 = wasm_v128_load(m->scale + p), s1 = wasm_v128_load(m->scale + p + 4);
    v128_t s2 = wasm_v128_load(m->scale + p + 8), s3 = wasm_v128_load(m->scale + p + 12);
    for (int k = 0; k < inputs; k++, from += PANEL, to += PANEL) {
      v128_t bytes = wasm_v128_load(from);
      v128_t low = wasm_i16x8_extend_low_i8x16(bytes), high = wasm_i16x8_extend_high_i8x16(bytes);
      wasm_v128_store(to, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_i32x4_extend_low_i16x8(low)), s0));
      wasm_v128_store(to + 4, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_i32x4_extend_high_i16x8(low)), s1));
      wasm_v128_store(to + 8, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_i32x4_extend_low_i16x8(high)), s2));
      wasm_v128_store(to + 12, wasm_f32x4_mul(wasm_f32x4_convert_i32x4(wasm_i32x4_extend_high_i16x8(high)), s3));
    }
  }
}

// out[row][0..16) = sum over k of x[row][k] * w[k][0..16), plus bias. One to four rows at a time.
#define KERNEL(ROWS)                                                                                                   \
  static void kernel##ROWS(const float *x, int stride, int inputs, const float *w, const float *bias, float *out,      \
                           int out_stride) {                                                                           \
    v128_t acc[ROWS][4];                                                                                               \
    for (int r = 0; r < ROWS; r++)                                                                                     \
      for (int c = 0; c < 4; c++) acc[r][c] = bias ? wasm_v128_load(bias + c * 4) : wasm_f32x4_splat(0);               \
    for (int k = 0; k < inputs; k++, w += PANEL) {                                                                     \
      v128_t w0 = wasm_v128_load(w), w1 = wasm_v128_load(w + 4), w2 = wasm_v128_load(w + 8), w3 = wasm_v128_load(w + 12); \
      _Pragma("clang loop unroll(full)") for (int r = 0; r < ROWS; r++) {                                              \
        v128_t v = wasm_v128_load32_splat(x + r * stride + k);                                                         \
        acc[r][0] = MADD(v, w0, acc[r][0]);                                                                            \
        acc[r][1] = MADD(v, w1, acc[r][1]);                                                                            \
        acc[r][2] = MADD(v, w2, acc[r][2]);                                                                            \
        acc[r][3] = MADD(v, w3, acc[r][3]);                                                                            \
      }                                                                                                                \
    }                                                                                                                  \
    for (int r = 0; r < ROWS; r++)                                                                                     \
      for (int c = 0; c < 4; c++) wasm_v128_store(out + r * out_stride + c * 4, acc[r][c]);                            \
  }
KERNEL(1)
KERNEL(4)

static void multiply(const float *x, int rows, int stride, int inputs, const float *w, int outputs, const float *bias,
                     float *out, int out_stride) {
  for (int p = 0; p < outputs; p += PANEL, w += PANEL * inputs) {
    const float *b = bias ? bias + p : 0;
    int r = 0;
    for (; r + 4 <= rows; r += 4) kernel4(x + r * stride, stride, inputs, w, b, out + r * out_stride + p, out_stride);
    for (; r < rows; r++) kernel1(x + r * stride, stride, inputs, w, b, out + r * out_stride + p, out_stride);
  }
}

static inline v128_t exp4(v128_t x) {
  x = wasm_f32x4_max(wasm_f32x4_min(x, wasm_f32x4_splat(88.0f)), wasm_f32x4_splat(-87.0f));
  v128_t n = wasm_f32x4_nearest(wasm_f32x4_mul(x, wasm_f32x4_splat(1.44269504088896341f)));
  v128_t r = wasm_f32x4_sub(x, wasm_f32x4_mul(n, wasm_f32x4_splat(0.693359375f)));
  r = wasm_f32x4_add(r, wasm_f32x4_mul(n, wasm_f32x4_splat(2.12194440e-4f)));
  v128_t y = wasm_f32x4_splat(1.9875691500e-4f);
  y = wasm_f32x4_add(wasm_f32x4_mul(y, r), wasm_f32x4_splat(1.3981999507e-3f));
  y = wasm_f32x4_add(wasm_f32x4_mul(y, r), wasm_f32x4_splat(8.3334519073e-3f));
  y = wasm_f32x4_add(wasm_f32x4_mul(y, r), wasm_f32x4_splat(4.1665795894e-2f));
  y = wasm_f32x4_add(wasm_f32x4_mul(y, r), wasm_f32x4_splat(1.6666665459e-1f));
  y = wasm_f32x4_add(wasm_f32x4_mul(y, r), wasm_f32x4_splat(5.0000001201e-1f));
  y = wasm_f32x4_mul(wasm_f32x4_mul(y, r), r);
  y = wasm_f32x4_add(wasm_f32x4_add(y, r), wasm_f32x4_splat(1.0f));
  v128_t power = wasm_i32x4_shl(wasm_i32x4_add(wasm_i32x4_trunc_sat_f32x4(n), wasm_i32x4_splat(127)), 23);
  return wasm_f32x4_mul(y, power);
}

// x * (1 + erf(x / sqrt 2)) / 2, with formula 7.1.26 of Abramowitz and Stegun (error below 1.5e-7).
static void gelu(float *x, int count) {
  const v128_t one = wasm_f32x4_splat(1.0f), half = wasm_f32x4_splat(0.5f);
  for (int i = 0; i < count; i += 4) {
    v128_t v = wasm_v128_load(x + i);
    v128_t z = wasm_f32x4_mul(wasm_f32x4_abs(v), wasm_f32x4_splat(0.70710678118654752f));
    v128_t t = wasm_f32x4_div(one, wasm_f32x4_add(one, wasm_f32x4_mul(z, wasm_f32x4_splat(0.3275911f))));
    v128_t p = wasm_f32x4_splat(1.061405429f);
    p = wasm_f32x4_add(wasm_f32x4_mul(p, t), wasm_f32x4_splat(-1.453152027f));
    p = wasm_f32x4_add(wasm_f32x4_mul(p, t), wasm_f32x4_splat(1.421413741f));
    p = wasm_f32x4_add(wasm_f32x4_mul(p, t), wasm_f32x4_splat(-0.284496736f));
    p = wasm_f32x4_add(wasm_f32x4_mul(p, t), wasm_f32x4_splat(0.254829592f));
    p = wasm_f32x4_mul(wasm_f32x4_mul(p, t), exp4(wasm_f32x4_neg(wasm_f32x4_mul(z, z))));
    // p is erfc(z): for negative x the factor is p / 2, for positive x it is 1 - p / 2.
    v128_t tail = wasm_f32x4_mul(p, half);
    v128_t factor = wasm_v128_bitselect(tail, wasm_f32x4_sub(one, tail), wasm_f32x4_lt(v, wasm_f32x4_splat(0)));
    wasm_v128_store(x + i, wasm_f32x4_mul(v, factor));
  }
}

static inline float sum4(v128_t v) {
  return wasm_f32x4_extract_lane(v, 0) + wasm_f32x4_extract_lane(v, 1) + wasm_f32x4_extract_lane(v, 2) + wasm_f32x4_extract_lane(v, 3);
}

// Softmax over the first count values. The row has room up to the next multiple of four.
static void softmax(float *x, int count, float factor) {
  float top = x[0];
  for (int i = 1; i < count; i++) top = x[i] > top ? x[i] : top;
  v128_t high = wasm_f32x4_splat(top), f = wasm_f32x4_splat(factor), total = wasm_f32x4_splat(0);
  int i = 0;
  for (; i + 4 <= count; i += 4) {
    v128_t e = exp4(wasm_f32x4_mul(wasm_f32x4_sub(wasm_v128_load(x + i), high), f));
    wasm_v128_store(x + i, e);
    total = wasm_f32x4_add(total, e);
  }
  float sum = sum4(total);
  for (; i < count; i++) {
    x[i] = wasm_f32x4_extract_lane(exp4(wasm_f32x4_splat((x[i] - top) * factor)), 0);
    sum += x[i];
  }
  v128_t inverse = wasm_f32x4_splat(1.0f / sum);
  for (i = 0; i + 4 <= count; i += 4) wasm_v128_store(x + i, wasm_f32x4_mul(wasm_v128_load(x + i), inverse));
  for (; i < count; i++) x[i] /= sum;
}

// x = norm(x + y), row by row. y may be missing.
static void add_and_norm(float *x, const float *y, int rows, const Norm *norm) {
  for (int r = 0; r < rows; r++, x += HIDDEN) {
    v128_t total = wasm_f32x4_splat(0);
    for (int i = 0; i < HIDDEN; i += 4) {
      v128_t v = wasm_v128_load(x + i);
      if (y) v = wasm_f32x4_add(v, wasm_v128_load(y + i));
      wasm_v128_store(x + i, v);
      total = wasm_f32x4_add(total, v);
    }
    v128_t mean = wasm_f32x4_splat(sum4(total) / HIDDEN), squares = wasm_f32x4_splat(0);
    for (int i = 0; i < HIDDEN; i += 4) {
      v128_t d = wasm_f32x4_sub(wasm_v128_load(x + i), mean);
      squares = wasm_f32x4_add(squares, wasm_f32x4_mul(d, d));
    }
    v128_t inverse = wasm_f32x4_splat(1.0f / __builtin_sqrtf(sum4(squares) / HIDDEN + 1e-12f));
    for (int i = 0; i < HIDDEN; i += 4) {
      v128_t d = wasm_f32x4_mul(wasm_f32x4_sub(wasm_v128_load(x + i), mean), inverse);
      wasm_v128_store(x + i, wasm_f32x4_add(wasm_f32x4_mul(d, wasm_v128_load(norm->weight + i)), wasm_v128_load(norm->bias + i)));
    }
    if (y) y += HIDDEN;
  }
}

static void attention(const Layer *layer, int n) {
  expand(&layer->query, HIDDEN, HIDDEN, weights1);
  multiply(hidden, n, HIDDEN, HIDDEN, weights1, HIDDEN, layer->query.bias, queries, HIDDEN);
  expand(&layer->key, HIDDEN, HIDDEN, weights1);
  multiply(hidden, n, HIDDEN, HIDDEN, weights1, HIDDEN, layer->key.bias, keys, HIDDEN);
  expand(&layer->value, HIDDEN, HIDDEN, weights1);
  multiply(hidden, n, HIDDEN, HIDDEN, weights1, HIDDEN, layer->value.bias, values, HIDDEN);
  const int wide = (n + PANEL - 1) / PANEL * PANEL;
  for (int h = 0; h < HEADS; h++) {
    // Keys as panels of 16 tokens: every token is one output of the product with the queries.
    for (int p = 0; p < wide; p += PANEL)
      for (int j = 0; j < PANEL; j++)
        for (int k = 0; k < HEAD; k++) packed[p * HEAD + k * PANEL + j] = p + j < n ? keys[(p + j) * HIDDEN + h * HEAD + k] : 0;
    multiply(queries + h * HEAD, n, HIDDEN, HEAD, packed, wide, 0, scores, wide);
    for (int r = 0; r < n; r++) softmax(scores + r * wide, n, 0.17677669529663687f);  // 1 / sqrt(32)
    for (int p = 0; p < HEAD; p += PANEL)
      for (int t = 0; t < n; t++)
        for (int j = 0; j < PANEL; j += 4)
          wasm_v128_store(packed + p * n + t * PANEL + j, wasm_v128_load(values + t * HIDDEN + h * HEAD + p + j));
    multiply(scores, n, wide, n, packed, HEAD, 0, mixed + h * HEAD, HIDDEN);
  }
  expand(&layer->mix, HIDDEN, HIDDEN, weights1);
  multiply(mixed, n, HIDDEN, HIDDEN, weights1, HIDDEN, layer->mix.bias, queries, HIDDEN);
  add_and_norm(hidden, queries, n, &layer->norm1);
}

static void feed_forward(const Layer *layer, int n) {
  expand(&layer->up, INNER, HIDDEN, weights1);
  expand(&layer->down, HIDDEN, INNER, weights2);
  for (int r = 0; r < n; r += CHUNK) {
    const int rows = n - r < CHUNK ? n - r : CHUNK;
    multiply(hidden + r * HIDDEN, rows, HIDDEN, HIDDEN, weights1, INNER, layer->up.bias, inner, INNER);
    gelu(inner, rows * INNER);
    multiply(inner, rows, INNER, INNER, weights2, HIDDEN, layer->down.bias, queries + r * HIDDEN, HIDDEN);
  }
  add_and_norm(hidden, queries, n, &layer->norm2);
}

// Tokens in, vector of length 1 out. n is at most 512.
EXPORT(embed) void embed(const Model *model, const int32_t *tokens, int n, float *out) {
  for (int t = 0; t < n; t++) {
    const int8_t *word = model->words + tokens[t] * HIDDEN;
    const float scale = model->word_scale[tokens[t]], *position = model->positions + t * HIDDEN;
    for (int i = 0; i < HIDDEN; i++) hidden[t * HIDDEN + i] = word[i] * scale + position[i];
  }
  add_and_norm(hidden, 0, n, &model->norm);
  for (uint32_t l = 0; l < model->layers; l++) {
    attention(&model->layer[l], n);
    feed_forward(&model->layer[l], n);
  }
  float *mean = mixed;
  for (int i = 0; i < HIDDEN; i++) mean[i] = 0;
  for (int t = 0; t < n; t++)
    for (int i = 0; i < HIDDEN; i++) mean[i] += hidden[t * HIDDEN + i];
  for (int i = 0; i < HIDDEN; i++) mean[i] /= n;
  expand(&model->out, model->outputs, HIDDEN, weights1);
  multiply(mean, 1, HIDDEN, HIDDEN, weights1, model->outputs, model->out.bias, out, model->outputs);
  float squares = 0;
  for (uint32_t i = 0; i < model->outputs; i++) squares += out[i] * out[i];
  const float inverse = 1.0f / __builtin_sqrtf(squares + 1e-24f);
  for (uint32_t i = 0; i < model->outputs; i++) out[i] *= inverse;
}
