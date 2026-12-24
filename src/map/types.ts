export interface StoredGroup {
  name: string;
  parent: number; // place of the larger group in the list, -1 for a large group
  colour: number; // place in the palette
  x: number; // where the name goes
  y: number;
  size: number; // number of notes
}

// The map as it is stored. Positions are whole numbers from 0 to 10,000.
export interface StoredMap {
  format: number;
  made: string; // date and time
  unit: number; // see MapResult
  notes: [path: string, x: number, y: number, group: number, subgroup: number][];
  groups: StoredGroup[];
}

export const MAP_FORMAT = 2; // 2: the links of the vault take part in the layout
