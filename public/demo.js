const review = document.getElementById('step-review')
const register = document.getElementById('step-register')
const arrival = document.getElementById('step-arrival')
const report = document.getElementById('step-report')
const next = document.getElementById('demo-next')
const reset = document.getElementById('demo-reset')
const repeat = document.getElementById('demo-repeat')
const download = document.getElementById('demo-report')
const status = document.getElementById('demo-status')

const steps = [
  { marker: review, action: 'Approve sample event' },
  { marker: register, action: 'Register sample participant', message: 'Sample event approved. Registration is open.' },
  { marker: arrival, action: 'Simulate scanning the QR pass', message: 'Alex Demo registered and received a sample QR pass.' },
  { marker: report, message: 'Alex Demo checked in. The attendance report is ready.' },
]
let step = 0

function render() {
  const current = steps[step]
  for (const { marker } of steps) marker.removeAttribute('aria-current')
  current.marker.setAttribute('aria-current', 'step')
  status.textContent = current.message || ''
  document.getElementById('demo-registered').textContent = step >= 2 ? '1' : '0'
  document.getElementById('demo-arrived').textContent = step === 3 ? '1' : '0'
  document.getElementById('demo-pass').hidden = step < 2
  reset.hidden = step === 0
  next.hidden = !current.action
  if (current.action) next.textContent = current.action
  repeat.hidden = download.hidden = step !== 3
}

download.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent('Registered,Checked in,Still expected\r\n1,1,0\r\n')
next.addEventListener('click', () => {
  step++
  render()
  if (step === 3) download.focus()
})
repeat.addEventListener('click', () => {
  status.textContent = 'Alex Demo is already checked in. The attendance total is still 1.'
})
reset.addEventListener('click', () => {
  step = 0
  render()
  next.focus()
})
render()
