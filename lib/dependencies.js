export function dependencies(record, refs, folder, extra) {
  const users = new Map(extra)
  for (const row of record.cases) {
    const add = name => {
      if (!name) return
      if (!users.has(name)) users.set(name, new Set())
      users.get(name).add(row.id)
    }
    for (const name of ['tasks.md', 'proposal.md', 'specs/' + row.capability + '/spec.md']) add(folder + '/' + name)
    if (row.surfaces?.length) add(refs.design)
    if (row.ia || row.flows?.length || row.surfaces?.length) add(refs.ia)
    const paths = record.paths.filter(p => row.flows?.some(f => f.id === p.id))
    for (const source of [...record.abilities.filter(a => a.id === row.ability?.id ||
      row.handoffs?.some(h => h.to?.id === a.id)), ...paths,
      ...record.paths.filter(p => paths.some(v => v.base?.id === p.id))].map(item => item.source)) {
      if (source === 'change:design.md') add(folder + '/design.md')
      else if (source?.startsWith('evidence:')) add(folder + '/evidence/' + source.slice(9))
      else add(refs[source])
    }
    for (const d of record.decisions) if (d.scenarios?.includes(row.id)) add(folder + '/evidence/' + d.source)
    for (const r of record.results) if (r.scenarios.includes(row.id)) add(folder + '/evidence/' + r.artifact)
  }
  return users
}
