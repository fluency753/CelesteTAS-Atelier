// English is a translation that AI made. Whoever reads the site in it is told so, once each time they come, until they
// say that they know.
import { EN, NOTED, device, tab } from './words.js'

export function notice() {
  if (!EN || device.get(NOTED) || tab.get(NOTED)) return
  const box = document.createElement('dialog')
  box.className = 'notice'
  box.setAttribute('aria-labelledby', 'notice-title')
  box.setAttribute('aria-describedby', 'notice-text')
  box.innerHTML = `<form method="dialog"><h2 id="notice-title">Translated by AI</h2>
<p id="notice-text">The English text on this site was translated by AI and may not be accurate. If in doubt, go by the TAS files themselves.</p>
<label><input type="checkbox"> Don't show this again</label>
<p class="do"><button class="main" autofocus>OK</button></p></form>`
  box.onclose = () => {
    tab.put(NOTED, 'yes')
    if (box.querySelector('input')!.checked) device.put(NOTED, 'yes')
    box.remove()
  }
  document.body.append(box)
  box.showModal()
}
