const generate = document.getElementById('generate-key')
const keyField = document.getElementById('new-admin-key')
const hashField = document.getElementById('cloudflare-hash')
const status = document.getElementById('key-setup-status')
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

generate.addEventListener('click', async () => {
  generate.disabled = true
  try {
    const key = hex(crypto.getRandomValues(new Uint8Array(32)))
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
    keyField.value = key
    hashField.value = hex(new Uint8Array(digest))
    document.getElementById('key-steps').hidden = false
    document.getElementById('copy-key').focus()
  } catch {
    status.textContent = 'Key generation needs a browser with a secure HTTPS connection.'
    generate.disabled = false
  }
})

function copyFrom(button, field, name) {
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(field.value)
      status.textContent = name + ' copied.'
    } catch {
      field.type = 'text'
      field.focus()
      field.select()
      status.textContent = name + ' selected. Copy it using your browser.'
    }
  })
}

copyFrom(document.getElementById('copy-key'), keyField, 'Admin key')
copyFrom(document.getElementById('copy-hash'), hashField, 'Cloudflare hash')
