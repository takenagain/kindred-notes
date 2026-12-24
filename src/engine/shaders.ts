// The model's arithmetic for the graphics chip, in WGSL. It does the same as native/kernel.c, for many texts at once: the
// tokens of all texts lie one after the other in one list. Numbers per token are stored as vectors of four.

const repeat = (count: number, line: (i: number) => string): string => Array.from({ length: count }, (_, i) => line(i)).join("\n");

export const ROWS = 2; // tokens that one thread of "multiply" works on. Measured on an M2 Max: 4 is 15 % slower, 8 far slower.

// half: store the values between two steps as 16-bit floats, which is faster where the chip can do it.
export const shaders = (half: boolean): string => `
${half ? "enable f16;\nalias Stored = vec4<f16>;" : "alias Stored = vec4<f32>;"}

struct Job { // where the numbers for this step are in the model file, in units of 16 bytes
  weight: u32,
  scale: u32,
  bias: u32,
  positions: u32,
  inputs: u32, // vectors per token
  outputs: u32,
  offset: u32, // where a token's part of the output starts
  curve: u32, // 1: bend the result with the GELU function
}

@group(0) @binding(0) var<uniform> rows: u32; // number of tokens or of texts
@group(0) @binding(1) var<uniform> job: Job;
@group(0) @binding(2) var<storage, read> model: array<vec4<u32>>;
@group(0) @binding(3) var<storage, read> tokens: array<vec4<u32>>; // word, place in its text, first token and length of the text
@group(0) @binding(4) var<storage, read> input: array<Stored>;
@group(0) @binding(5) var<storage, read_write> output: array<Stored>;
@group(0) @binding(6) var<storage, read_write> result: array<vec4<u32>>;

fn number4(place: u32) -> vec4f { return bitcast<vec4f>(model[place]); }

// x * (1 + erf(x / sqrt 2)) / 2, with formula 7.1.26 of Abramowitz and Stegun.
fn gelu(x: vec4f) -> vec4f {
  let z = abs(x) * 0.70710678118654752;
  let t = 1.0 / (1.0 + z * 0.3275911);
  let p = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * exp(-z * z);
  return x * select(1.0 - p * 0.5, p * 0.5, x < vec4f());
}

fn normalised(values: ptr<function, array<vec4f, 96>>, token: u32) {
  var sum = vec4f();
  for (var i = 0u; i < 96; i++) { sum += values[i]; }
  let mean = dot(sum, vec4f(1.0)) / 384.0;
  var squares = 0.0;
  for (var i = 0u; i < 96; i++) { let d = values[i] - mean; squares += dot(d, d); }
  let inverse = inverseSqrt(squares / 384.0 + 1e-12);
  for (var i = 0u; i < 96; i++) {
    output[token * 96 + i] = Stored((values[i] - mean) * inverse * number4(job.weight + i) + number4(job.bias + i));
  }
}

@compute @workgroup_size(32)
fn look_up(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= rows) { return; }
  let token = tokens[id.x];
  let scale = number4(job.scale + token.x / 4)[token.x % 4] * 127.0;
  var values: array<vec4f, 96>;
  for (var i = 0u; i < 96; i++) {
    values[i] = unpack4x8snorm(model[job.inputs + token.x * 24 + i / 4][i % 4]) * scale + number4(job.positions + token.y * 96 + i);
  }
  normalised(&values, id.x);
}

@compute @workgroup_size(32)
fn add_and_norm(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= rows) { return; }
  var values: array<vec4f, 96>;
  for (var i = 0u; i < 96; i++) { values[i] = vec4f(output[id.x * 96 + i]) + vec4f(input[id.x * 96 + i]); }
  normalised(&values, id.x);
}

// Rows times matrix. The 8-bit weights lie in panels of 16 outputs. A thread does ${ROWS} rows of one panel.
@compute @workgroup_size(32)
fn multiply(@builtin(global_invocation_id) id: vec3u) {
  let first = id.x * ${ROWS};
  if (first >= rows) { return; }
  var place = job.weight + id.y * job.inputs * 4;
  ${repeat(ROWS, (r) => `var sum${r}: mat4x4f; let row${r} = (first + ${r}) * job.inputs;`)}
  for (var k = 0u; k < job.inputs; k++) {
    ${repeat(ROWS, (r) => `let x${r} = vec4f(input[row${r} + k]);`)}
    ${repeat(4, (i) => `{
      let w = model[place + ${i}];
      let block = mat4x4f(unpack4x8snorm(w.x), unpack4x8snorm(w.y), unpack4x8snorm(w.z), unpack4x8snorm(w.w));
      ${repeat(ROWS, (r) => `sum${r} += block * x${r}[${i}];`)}
    }`)}
    place += 4;
  }
  for (var c = 0u; c < 4; c++) {
    let scale = number4(job.scale + id.y * 4 + c) * 127.0;
    let bias = number4(job.bias + id.y * 4 + c);
    ${repeat(
      ROWS,
      (r) => `{
      let y = sum${r}[c] * scale + bias;
      output[(first + ${r}) * job.outputs + job.offset + id.y * 4 + c] = Stored(select(y, gelu(y), job.curve == 1));
    }`,
    )}
  }
}

// One thread does one token in one of the 12 heads. Per token the input holds 96 vectors of queries, 96 of keys and 96 of
// values. The weights are kept relative to the highest score so far, so that no list of scores is needed.
@compute @workgroup_size(32)
fn attend(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= rows) { return; }
  let token = tokens[id.x];
  let head = id.y * 8;
  ${repeat(8, (i) => `let q${i} = vec4f(input[id.x * 288 + head + ${i}]); var sum${i}: vec4f;`)}
  var key = token.z * 288 + 96 + head;
  var highest = -1e30;
  var total = 0.0;
  for (var n = 0u; n < token.w; n++) {
    let score = (${Array.from({ length: 8 }, (_, i) => `dot(q${i}, vec4f(input[key + ${i}]))`).join(" + ")}) * 0.17677669529663687;
    if (score > highest) {
      let less = exp(highest - score);
      highest = score;
      total *= less;
      ${repeat(8, (i) => `sum${i} *= less;`)}
    }
    let share = exp(score - highest);
    total += share;
    ${repeat(8, (i) => `sum${i} += share * vec4f(input[key + ${96 + i}]);`)}
    key += 288;
  }
  ${repeat(8, (i) => `output[id.x * 96 + head + ${i}] = Stored(sum${i} / total);`)}
}

// The mean of the tokens of a text. The texts follow after the tokens in the list, at job.positions.
@compute @workgroup_size(96)
fn gather(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
  let text = tokens[job.positions + group.x];
  var sum = vec4f();
  for (var n = 0u; n < text.w; n++) { sum += vec4f(input[(text.z + n) * 96 + i]); }
  output[group.x * 96 + i] = Stored(sum / f32(text.w));
}

// Makes the length 1 and packs the numbers into bytes.
@compute @workgroup_size(32)
fn finish(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= rows) { return; }
  let first = id.x * job.inputs;
  var squares = 0.0;
  for (var i = 0u; i < job.inputs; i++) { let v = vec4f(input[first + i]); squares += dot(v, v); }
  let inverse = inverseSqrt(squares + 1e-24);
  for (var i = 0u; i < job.inputs; i += 4) {
    result[(first + i) / 4] = vec4u(
      pack4x8snorm(vec4f(input[first + i]) * inverse), pack4x8snorm(vec4f(input[first + i + 1]) * inverse),
      pack4x8snorm(vec4f(input[first + i + 2]) * inverse), pack4x8snorm(vec4f(input[first + i + 3]) * inverse));
  }
}
`;
