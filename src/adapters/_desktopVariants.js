export const FEDORA_DESKTOPS = new Map([
  ['Workstation', 'Workstation'],
  ['KDE', 'KDE Plasma'],
  ['Silverblue', 'Silverblue（原子·GNOME）'],
  ['Kinoite', 'Kinoite（原子·KDE Plasma）'],
  ['Sericea', 'Sericea（原子·Sway）'],
  ['Onyx', 'Onyx（原子·Budgie）'],
  ['COSMIC-Atomic', 'COSMIC Atomic（原子·COSMIC）'],
  ['Sway-Atomic', 'Sway Atomic（原子·Sway）'],
  ['Budgie-Atomic', 'Budgie Atomic（原子·Budgie）'],
]);


export function fedoraVariant(group, subvariant, filename) {
  if (FEDORA_DESKTOPS.has(group)) return FEDORA_DESKTOPS.get(group);
  if (group !== 'Spins' && group !== 'Labs') return null;
  const name = subvariant || filename.match(/^Fedora-(.+?)-Live-/i)?.[1];
  if (!name || name === group) return null;
  const label = /^(Mate|MATE_Compiz)$/i.test(name) ? 'MATE Compiz' : name.replace(/_/g, ' ');
  return label + (group === 'Labs' ? '（Labs）' : '（Spin）');
}

export const DEBIAN_LIVE = [
  ['gnome', 'GNOME'], ['kde', 'KDE Plasma'], ['xfce', 'XFCE'],
  ['cinnamon', 'Cinnamon'], ['mate', 'MATE'], ['lxde', 'LXDE'],
  ['lxqt', 'LXQt'], ['debian-junior', 'Debian Junior'], ['standard', 'Standard'],
];
