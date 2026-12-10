// lib/form/dbFieldParams.js
export function parseDbParameters(parameters) {
  if (!parameters || typeof parameters !== 'string') return {};
  // Split on whitespace that's between key=value pairs
  const out = {};
  const regex = /(\w+)=((?:"[^"]*")|(?:'[^']*')|\S+)/g;
  let m;
  while ((m = regex.exec(parameters)) !== null) {
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[m[1]] = v;
  }
  return out;
}