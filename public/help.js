(() => {
  const panel = document.getElementById('help-panel')
  const toggle = document.getElementById('help-toggle')
  const log = document.getElementById('help-log')
  const question = document.getElementById('help-question')
  let publicEvents = []

  document.addEventListener('checkin:events', event => { publicEvents = event.detail })

  const topics = [
    {
      match: /\b(cancel|withdraw)\b.*\b(my |a )?(registration|sign\s*up)\b/,
      reply: 'Open your event page and use Contact the organizer for help withdrawing. Removing a saved QR from My passes only removes the copy in this browser.',
      links: [['Browse events', '#events']],
    },
    {
      match: /\b(registration|register|sign\s*up)\b.*\b(closed|closing|reopen|close|deadline)\b|\b(close|reopen)\b.*\bregistration\b/,
      reply: 'If registration is closed, use the public contact on the event page to ask about availability. Organizers can reopen their event from the Organizer dashboard.',
      links: [['Browse events', '#events'], ['Organizer dashboard', '#organizer']],
    },
    {
      match: /\b(organizer|organiser)\b.*\b(key|code|password)\b|\b(key|code|password)\b.*\b(organizer|organiser)\b/,
      reply: 'Your organizer key is issued when you submit an event. Enter it under View participant totals. If you lose it, the site admin can replace it after verifying that you organize the event.',
      links: [['Open Organizer', '#organizer']],
    },
    {
      match: /\b(admin|owner)\b.*\b(key|code|password|login|sign)\b|\b(key|password|login)\b.*\b(admin|owner)\b/,
      reply: 'The Admin desk uses the site owner’s private access key. Open Admin and paste the key you were given. If you need it again, contact the site owner privately. Keep keys out of this chat.',
      links: [['Open Admin', '#check-in']],
    },
    {
      match: /\b(approve|approval|pending|review|discard)\b/,
      reply: 'New events need admin approval before they appear publicly. When a live event is edited, the last approved details stay visible. Admins review submissions in Pending approval.',
      links: [['Open Admin', '#check-in']],
    },
    {
      match: /\b(poster|banner)\b/,
      reply: 'In Organizer, upload a JPG, PNG, or WebP up to 12 MB when creating or editing an event. The poster appears on the listing and registration page after approval.',
      links: [['Open Organizer', '#organizer']],
    },
    {
      match: /\b(delete|hide|restore|cancel|edit|reschedule)\b.*\b(event|listing|hackathon)\b/,
      reply: 'Enter your organizer key to edit or delete your event. Deleting stops registration and check-in. Admin can restore it as hidden, then approve it if it should go live again.',
      links: [['Open Organizer', '#organizer']],
    },
    {
      match: /\b(scan\w*|camera|check[ -]?in|already checked)\b/,
      reply: 'In Admin, unlock the desk, select the event, and choose Start camera. Allow camera access and hold the pass in view. You can also upload a QR image or type the pass code if the camera is unavailable.',
      links: [['Open Admin', '#check-in']],
    },
    {
      match: /\b(qr|passes?|ticket\w*|lost|recover|download)\b/,
      reply: 'Open My passes on the browser you registered with. You can show or download the QR from there. If you used another device or cleared your browser data, ask the site admin to help recover your pass.',
      links: [['Open My passes', '#passes']],
    },
    {
      match: /\b(counts?|totals?|how many|attendees|participants)\b/,
      reply: 'The Organizer dashboard shows registration and check-in totals for your event. Only the site admin can view individual participant details.',
      links: [['Open Organizer', '#organizer']],
    },
    {
      match: /\b(organizer|organiser|publish|host|submit|create|organize|organise|add an event)\b/,
      reply: 'Open Organizer, enter the event details and optional poster, then choose Submit for review. Save the organizer key so you can edit the listing and track totals later.',
      links: [['Open Organizer', '#organizer']],
    },
    {
      match: /\b(register\w*|registration|sign\s*up|join|participate|enroll|enrol)\b/,
      reply: 'Open Events, choose an event, and fill in your name and email. Select Get my QR pass, then download it or open it later from My passes.',
      links: [['Browse events', '#events']],
    },
    {
      match: /\b(privacy|email|data)\b/,
      reply: 'Your registration details are visible to the site admin. The site shows your QR pass after registration. Save it from the page or find it later under My passes on the same browser.',
      links: [['Open My passes', '#passes']],
    },
  ]

  function eventDetails(query) {
    const named = publicEvents.find(event => query.includes(event.name.toLowerCase()))
    const lookup = named ? query.replace(named.name.toLowerCase(), '') : query
    const explicitDetails = /\b(date|time|venue|location|contact|schedule|details|address)\b|\b(?:where|when)\b.*\b(event|hackathon|workshop)\b/.test(lookup)
    if (!explicitDetails && !(named && /\b(where|when)\b/.test(lookup))) return null
    if (!named && /\b(qr|pass|key|password)\b/.test(lookup)) return null
    const current = publicEvents.find(event => location.hash === '#register/' + event.id)
    const selected = named || current || (publicEvents.length === 1 ? publicEvents[0] : null)
    if (!selected) {
      const links = publicEvents.slice(0, 4).map(event => [event.name, '#register/' + event.id])
      return { reply: 'Which event are you asking about? Open its page to see the published schedule, venue and contact.', links }
    }
    const schedule = [selected.event_date, selected.event_time, selected.time_zone].filter(Boolean).join(' ')
    const details = [schedule && 'Schedule: ' + schedule, selected.venue && 'Venue: ' + selected.venue,
      selected.contact && 'Public contact: ' + selected.contact].filter(Boolean)
    return {
      reply: selected.name + (details.length ? '\n' + details.join('\n') : ' hasn’t published its schedule or venue yet.'),
      links: [['Open event', '#register/' + selected.id]],
    }
  }

  function answer(value) {
    const query = value.toLowerCase().replace(/[’‘]/g, "'")
    if (/^[0-9a-f]{64}$/i.test(query.trim())) {
      return { reply: 'That looks like a private key. Enter it in the Organizer or Admin form and keep it out of messages.' }
    }
    if (/^(thanks|thank you|cheers)[!. ]*$/i.test(query)) {
      return { reply: 'You’re welcome!' }
    }
    return eventDetails(query) || topics.find(topic => topic.match.test(query)) || {
      reply: 'I can help with how this site works. Try asking how to register, where to find a QR pass, or how to publish an event.',
      links: [['Events', '#events'], ['My passes', '#passes'], ['Organizer', '#organizer']],
    }
  }

  function bubble(message, links = [], sender = 'helper') {
    const entry = document.createElement('div')
    entry.className = 'help-bubble' + (sender === 'visitor' ? ' help-visitor' : '')
    const label = document.createElement('span')
    label.className = 'sr-only'
    label.textContent = sender === 'visitor' ? 'You: ' : 'Helper: '
    entry.append(label, document.createTextNode(message))
    if (links.length) {
      const actions = document.createElement('div')
      actions.className = 'help-actions'
      for (const [title, href] of links) {
        const link = document.createElement('a')
        link.textContent = title
        link.href = href
        actions.append(link)
      }
      entry.append(actions)
    }
    log.append(entry)
    log.scrollTop = log.scrollHeight
  }

  function ask(text) {
    const value = text.trim()
    if (!value) return
    const result = answer(value)
    const visibleQuestion = value.replace(/\b[0-9a-f]{64}\b/ig, '[private key hidden]')
    bubble(visibleQuestion, [], 'visitor')
    bubble(result.reply, result.links)
    question.value = ''
  }

  function setOpen(open, focus = true) {
    panel.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    if (open) {
      if (matchMedia('(max-width: 560px)').matches) document.getElementById('help-close').focus()
      else question.focus()
    } else if (focus) toggle.focus()
  }

  toggle.addEventListener('click', () => setOpen(panel.hidden))
  document.getElementById('help-close').addEventListener('click', () => setOpen(false))
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') setOpen(false)
  })
  document.getElementById('help-form').addEventListener('submit', event => {
    event.preventDefault()
    ask(question.value)
  })
  for (const button of panel.querySelectorAll('.help-topics button')) {
    button.addEventListener('click', () => ask(button.textContent))
  }
  log.addEventListener('click', event => {
    const link = event.target.closest('a')
    if (!link) return
    setOpen(false, link.hash === location.hash)
  })
})()
