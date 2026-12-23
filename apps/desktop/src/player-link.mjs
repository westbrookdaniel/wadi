// Which links Wadi hands to the system for another player. These are the players in Settings; any other kind asks first.
const blocked = ['javascript', 'data', 'vbscript', 'file', 'shell', 'powershell', 'cmd', 'ms-settings'];
const known = ['https', 'http', 'vlc', 'vlc-x-callback', 'iina', 'mpv', 'infuse', 'open-vidhub', 'outplayer', 'moonplayer', 'cineultra'];

export async function openPlayerLink(value, { ask, open }) {
  const scheme = typeof value === 'string' && value.length <= 10000 && value.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (!scheme || blocked.includes(scheme)) throw new Error('Unsupported player link');
  if (known.includes(scheme) || await ask(scheme)) await open(value);
}
