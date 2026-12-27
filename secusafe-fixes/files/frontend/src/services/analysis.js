// Vercel accepts ~4 MiB per request, so large files are sent in several chunks.
const CHUNK_BYTES = 3 * 1024 * 1024


function splitRecords(records) {
  const chunks = []
  let current = []
  let size = 2
  for (const row of records) {
    const width = JSON.stringify(row.slice(0, 8)).length + 1
    if (current.length && size + width > CHUNK_BYTES) {
      chunks.push(current)
      current = []
      size = 2
    }
    current.push(row)
    size += width
  }
  if (current.length) chunks.push(current)
  return chunks
}


async function requestRisk(records) {
  const response = await fetch('/api/risk', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify(records.map(row => row.slice(0,8)))
  })
  if (response.status === 413) throw Error('Слишком большой файл для анализа. Уменьшите объём данных.')
  if (response.status === 429) throw Error('Слишком много запросов. Подождите минуту и повторите.')
  if (!response.headers.get('content-type')?.includes('application/json')) throw Error('Сервис анализа временно недоступен.')
  const analysis = await response.json()
  if (!response.ok) throw Error(analysis.error || 'Не удалось рассчитать риск.')
  let warnings = []
  const encoded = response.headers.get('X-Secusafe-Warnings')
  if (encoded) {
    try { warnings = JSON.parse(decodeURIComponent(encoded)) } catch { warnings = [] }
  }
  return {analysis, warnings}
}


async function scoreBatch(batch) {
  const analysis = Object.create(null)
  const warnings = new Set()
  for (const chunk of splitRecords(batch.records)) {
    const part = await requestRisk(chunk)
    Object.assign(analysis, part.analysis)
    part.warnings.forEach(message => warnings.add(message))
  }
  const maxima = Object.create(null)
  for (const row of batch.records) {
    const entry = analysis[row[0]]
    if (!entry || !Number.isInteger(entry.score)) throw Error('Сервис вернул неполный результат. Повторите загрузку.')
    if (!Number.isInteger(entry.ml)) throw Error('Перезапустите сервер Secusafe для расчёта ML.')
    row[8] = entry.score
    for (const id of [row[2], row[3]]) maxima[id] = Math.max(maxima[id] ?? 0, entry.score)
  }
  batch.method = 'hybrid'
  batch.analysis = analysis
  batch.accountRisks = maxima
  batch.warnings = [...warnings]
}


function prepareExport(download, records) {
  const lines = ['transaction_id,risk_score']
  for (const row of records) {
    const id = /[\",\r\n]/.test(row[0]) ? '"' + row[0].replaceAll('"','""') + '"' : row[0]
    lines.push(id + ',' + row[8])
  }
  if (download.href) URL.revokeObjectURL(download.href)
  download.href = URL.createObjectURL(new Blob([lines.join('\r\n') + '\r\n'], {type:'text/csv;charset=utf-8'}))
  download.hidden = false
}
