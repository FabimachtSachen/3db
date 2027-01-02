// Preview-only triangle reduction for indexed 3MF meshes.
// The source vertex list and source 3MF files are never mutated.
// This is a grid-clustering LOD, not a topology-preserving remesher.
export type IndexedReduction = {
  indices: Uint32Array;
  vertices: number[][];
  sourceTriangles: number;
  reduced: boolean;
};

function triangleIndicesValid(indices: Uint32Array, vertexCount: number) {
  for (const index of indices) {
    if (index >= vertexCount) throw Error('Ungültiger 3MF-Dreiecksindex');
  }
}

export function reduceIndexedTriangles(
  vertices: readonly (readonly number[])[],
  indices: Uint32Array,
  budget: number,
): IndexedReduction {
  if (indices.length % 3 || !indices.length || !Number.isInteger(budget) || budget < 1) {
    throw Error('Ungültiges 3MF-Vorschau-Budget');
  }
  const sourceTriangles = indices.length / 3;
  triangleIndicesValid(indices, vertices.length);
  if (sourceTriangles <= budget) {
    return {indices, vertices: vertices.map(v => [...v]), sourceTriangles, reduced: false};
  }
  // Reject invalid model coordinates before choosing a coarse mesh.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const v of vertices) {
    if (v.length !== 3 || v.some(n => !Number.isFinite(n) || Math.abs(n) > 1e9))
      throw Error('Ungültige 3MF-Modellkoordinaten');
    for (let axis = 0; axis < 3; axis++) {
      lo[axis] = Math.min(lo[axis], v[axis]);
      hi[axis] = Math.max(hi[axis], v[axis]);
    }
  }
  const span = hi.map((n, i) => n - lo[i]);
  if (!span.some(n => n > 0)) throw Error('3MF besitzt keine Ausdehnung');
  const bound = (v: number, lower: number, upper: number) => Math.min(upper, Math.max(lower, v));
  const encode = (x: number, y: number, z: number) => (x * 2049 + y) * 2049 + z;
  let lower = 2, upper = 2048;
  let best: {indices: Uint32Array; vertices: number[][]} | null = null;
  let bestCount = -1;
  for (let attempt = 0; attempt < 12 && lower <= upper; attempt++) {
    const resolution = Math.floor((lower + upper) / 2);
    const cellIndices = new Float64Array(vertices.length);
    const cellPoints = new Map<number, number[]>();
    for (let i = 0; i < vertices.length; i++) {
      const c = [0, 0, 0];
      for (let axis = 0; axis < 3; axis++) {
        c[axis] = span[axis] === 0 ? 0
          : bound(Math.round((vertices[i][axis] - lo[axis]) * resolution / span[axis]), 0, resolution);
      }
      const key = encode(c[0], c[1], c[2]);
      cellIndices[i] = key;
      if (!cellPoints.has(key)) {
        cellPoints.set(key, c.map((n, axis) => span[axis] === 0
          ? lo[axis] : lo[axis] + span[axis] * n / resolution));
      }
    }
    const seen = new Set<string>();
    const candidates: number[] = [];
    let tooMany = false;
    for (let i = 0; i < indices.length; i += 3) {
      const a = cellIndices[indices[i]], b = cellIndices[indices[i + 1]], c = cellIndices[indices[i + 2]];
      if (a === b || b === c || a === c) continue;
      const keys = [a, b, c].sort((x, y) => x - y);
      const signature = keys.join(':');
      if (seen.has(signature)) continue;
      // Do not store zero-area triangles resulting from clustering.
      const p = cellPoints.get(a)!, q = cellPoints.get(b)!, r = cellPoints.get(c)!;
      const ab = q.map((n, j) => n - p[j]), ac = r.map((n, j) => n - p[j]);
      const cx = ab[1] * ac[2] - ab[2] * ac[1];
      const cy = ab[2] * ac[0] - ab[0] * ac[2];
      const cz = ab[0] * ac[1] - ab[1] * ac[0];
      if (cx * cx + cy * cy + cz * cz < 1e-22) continue;
      seen.add(signature);
      candidates.push(a, b, c);
      if (candidates.length / 3 > budget) {tooMany = true; break;}
    }
    if (tooMany) {
      upper = resolution - 1;
    } else {
      const triangleCount = candidates.length / 3;
      if (triangleCount > bestCount) {
        const used = new Map<number, number>();
        const outputVertices: number[][] = [], outputIndices = new Uint32Array(candidates.length);
        for (let i = 0; i < candidates.length; i++) {
          const key = candidates[i];
          if (!used.has(key)) {
            used.set(key, outputVertices.length);
            outputVertices.push(cellPoints.get(key)!);
          }
          outputIndices[i] = used.get(key)!;
        }
        best = {indices: outputIndices, vertices: outputVertices};
        bestCount = triangleCount;
      }
      lower = resolution + 1;
    }
  }
  if (!best || !best.indices.length) throw Error('3MF-Vorschau kann nicht sicher vereinfacht werden');
  return {...best, sourceTriangles, reduced: true};
}
