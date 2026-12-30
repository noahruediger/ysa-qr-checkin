/**
 * Extra details for Other > List printer that the everyday people list leaves out, so phones aren't
 * sent everyone's emergency contacts all day. Staff only (same checks as every other request).
 *
 * Setup: add this file next to Code.gs (+ next to Files > Script, name it "Lists"). Then
 * Deploy > Manage deployments > Edit > New version.
 */
function printList_() {
  var reg = readRegistrants_(), map = reg.map, people = {};
  function g(row, h) { return map[h] ? String(row[map[h] - 1] == null ? '' : row[map[h] - 1]).replace(/\s+/g, ' ').trim() : ''; }
  visibleRows_(reg).forEach(function (row) {
    var id = g(row, 'QR ID');
    if (id) people[id] = { en: g(row, 'Emergency Contact Name'), er: g(row, 'Emergency Contact Relationship'), ep: map['Emergency Contact Mobile'] ? phoneText_(row[map['Emergency Contact Mobile'] - 1]) : '' };
  });
  return { ok: true, people: people };
}
