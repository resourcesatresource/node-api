// Never discard conflicting values or connection IDs during reconciliation.
function planMerge(records) {
  const sorted = [...records].sort((a, b) =>
    (b.connections || []).length - (a.connections || []).length ||
    String(a._id).localeCompare(String(b._id)),
  );
  const canonical = sorted[0];
  const conflicts = [];
  const fields = {};
  for (const field of ["name", "bio", "phone", "isGold"]) {
    const values = sorted.map((record) => record[field]).filter((value) => value !== undefined && value !== null && value !== "");
    const distinct = [...new Set(values)];
    if (distinct.length > 1) conflicts.push(`Conflicting ${field} values`);
    if (distinct.length === 1) fields[field] = distinct[0];
  }
  const connections = [];
  const seen = new Map();
  for (const record of sorted) {
    for (const connection of record.connections || []) {
      if (!connection._id) { conflicts.push("Connection missing _id"); continue; }
      const id = String(connection._id);
      const value = JSON.stringify(connection);
      if (seen.has(id)) {
        if (seen.get(id) !== value) conflicts.push(`Conflicting connection ${id}`);
      } else {
        seen.set(id, value);
        connections.push(connection);
      }
    }
  }
  return { canonical, duplicates: sorted.slice(1), connections, fields, conflicts };
}
module.exports = { planMerge };
