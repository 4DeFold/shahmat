const picker = document.querySelector('#csv')
const zone = document.querySelector('#drop')
const statusText = document.querySelector('#notice')
const report = document.querySelector('#summary')

function* rows(text, delimiter) {
  let row = [], field = '', quoted = false
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n'
    if (c === '"') {
      if (quoted && text[i+1] === '"') {
        field += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === delimiter || c === '\n' || c === '\r')) {
      row.push(field.trim())
      field = ''
      if (c !== delimiter) {
        if (row.length > 1 || row[0]) yield row
        row = []
      }
    } else field += c
  }
  if (quoted) throw Error('В CSV не закрыты кавычки.')
}

function cents(value, line) {
  let v = value.replace(/₸|KZT|\s/gi,'')
  if (v.includes(',') && v.includes('.')) {
    v = v.replaceAll(v.lastIndexOf(',') > v.lastIndexOf('.') ? '.' : ',', '')
  }
  const match = /^([+-]?)(\d+)(?:[.,](\d{1,2}))?$/.exec(v)
  if (!match) throw Error('Проверьте сумму в записи № ' + line + '.')
  return BigInt(match[1] + match[2] + (match[3] || '').padEnd(2,'0'))
}

function summarize(text) {
  const header = text.trimStart().split(/[\r\n]/,1)[0].replace(/"[^"]*"/g,'')
  const delimiter = [';',',','\t'].sort((a,b)=>header.split(b).length-header.split(a).length)[0]
  const data = rows(text, delimiter)
  const columns = (data.next().value || []).map(s=>s.toLowerCase())
  const indices = schema.map(([key])=>columns.indexOf(key))
  const risk = columns.findIndex(key=>['risk','risk_score'].includes(key))
  if (indices.includes(-1) || columns.length !== 8 + Number(risk >= 0)) {
    throw Error('Проверьте названия восьми столбцов в разделе «Формат таблицы?».')
  }
  const records = []
  const accounts = new Set()
  let total = 0n, count = 0
  for (const row of data) {
    count++
    const fields = indices.map(i=>row[i])
    if (row.length !== columns.length || fields.some(v=>!v)) throw Error('Проверьте столбцы в записи № ' + count + '.')
    accounts.add(fields[2])
    accounts.add(fields[3])
    const minor = cents(fields[4], count)
    if (minor <= 0n) throw Error('Сумма должна быть положительной в записи № ' + count + '.')
    total += minor
    fields[4] = String(minor / 100n) + (minor % 100n ? '.' + String(minor % 100n).padStart(2,'0') : '')
    records.push(fields)
  }
  if (!count) throw Error('В файле нет транзакций.')
  const abs = total < 0n ? -total : total
  const fraction = abs % 100n
  const sum = (total < 0n ? '−' : '') + (abs / 100n).toLocaleString('ru-RU') +
    (fraction ? ',' + String(fraction).padStart(2,'0') : '') + ' ₸'
  return {records, values:[count, accounts.size, sum]}
}

let revision = 0
async function load(files) {
  const request = ++revision
  report.hidden = true
  statusText.textContent = 'Чтение файла…'
  try {
    if (files.length !== 1 || !/\.csv$/i.test(files[0].name)) throw Error('Выберите один файл в формате CSV.')
    const file = files[0]
    const bytes = await file.arrayBuffer()
    if (request !== revision) return
    let text
    try { text = new TextDecoder('utf-8',{fatal:true}).decode(bytes) }
    catch { text = new TextDecoder('windows-1251').decode(bytes) }
    const batch = {...summarize(text), name:file.name}
    statusText.textContent = 'Расчёт риска…'
    await scoreBatch(batch)
    if (request !== revision) return
    sessionStorage.setItem('secusafe.batch', JSON.stringify(batch))
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith('secusafe.view:') || key.startsWith('secusafe.last:')) sessionStorage.removeItem(key)
    }
    display(batch)
    statusText.textContent = batch.warnings?.length ? batch.warnings.join(' ') : ''
  } catch (error) {
    if (request !== revision) return
    report.hidden = !sessionStorage.getItem('secusafe.batch')
    statusText.textContent = error.name === 'QuotaExceededError' ? 'Недостаточно места в браузере для этой таблицы.'
      : error instanceof TypeError ? 'Сервер недоступен. Запустите Start.command и откройте http://127.0.0.1:8765/' : error.message
  }
}
zone.onclick = e => {
  if (e.target.id !== 'format') picker.click()
}
picker.onchange = () => {
  if (picker.files.length) load(picker.files)
  picker.value = ''
}
for (const type of ['dragover','drop']) window.addEventListener(type,e=>e.preventDefault())
zone.ondragover = () => zone.classList.add('over')
zone.ondragleave = e => {
  if (!zone.contains(e.relatedTarget)) zone.classList.remove('over')
}
zone.ondrop = e => {
  zone.classList.remove('over')
  load(e.dataTransfer.files)
}

const schema = [
  ['transaction_id','Номер операции','T000123'],
  ['timestamp','Дата и время','2026-11-14 03:12:45'],
  ['sender_account','Счёт отправителя','ACC0042'],
  ['receiver_account','Счёт получателя','ACC0187'],
  ['amount','Сумма в тенге','49900'],
  ['channel','Канал операции','mobile / atm / card / web'],
  ['city','Город операции','Актобе'],
  ['sender_account_age_days','Сколько дней существует счёт отправителя','12']
]
const guide = document.querySelector('#guide')
for (const [name, label, example] of schema) {
  const term = document.createElement('dt')
  term.textContent = name
  const detail = document.createElement('dd')
  const sample = document.createElement('span')
  sample.textContent = example
  detail.append(label,sample)
  guide.querySelector('dl').append(term,detail)
}
document.querySelector('#format').onclick = () => {
  if (narrow.matches) setPanel(0,false)
  guide.hidden = false
  setPanel(1,true)
  guide.scrollTop = 0
}
function display(batch) {
  report.querySelectorAll('dd').forEach((el,i)=>countUp(el,batch.values[i]))
  document.querySelector('#filename').textContent = batch.name
  document.querySelector('#choose').textContent = 'Заменить файл'
  const download = report.querySelector('#export')
  prepareExport(download, batch.records)
  report.hidden = false
  if (!reducedMotion.matches) {
    download.animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],
      {duration:320,delay:120,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'})
  }
}
const saved = sessionStorage.getItem('secusafe.batch')
if (saved) display(JSON.parse(saved))
