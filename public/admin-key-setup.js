const generate = document.getElementById('generate-key')
const keyField = document.getElementById('new-admin-key')
const status = document.getElementById('key-setup-status')

generate.addEventListener('click', () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  keyField.value = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  generate.disabled = true
  document.getElementById('key-steps').hidden = false
  document.getElementById('copy-key').focus()
})

document.getElementById('copy-key').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(keyField.value)
    status.textContent = 'Admin key copied.'
  } catch {
    keyField.type = 'text'
    keyField.focus()
    keyField.select()
    status.textContent = 'Admin key selected. Copy it using your browser.'
  }
})
