'use strict';
// npm run try -- <ejemplo>: copia al portapapeles un objeto de ejemplo, como hace el juego con
// Ctrl+C. Con la app abierta, la ventana aparece sola: sirve para probarla sin Path of Exile 2.
// Sin argumento, enseña la lista. Usa el mercado real, así que gasta búsquedas del límite de GGG.
const { spawnSync } = require('node:child_process');

const SEP = '--------';
const ITEMS = {
  anillo: ['anillo normalito: hay anuncios iguales', [
    'Item Class: Rings', 'Rarity: Rare', 'Grim Loop', 'Ruby Ring', SEP, 'Requires: Level 40', SEP, 'Item Level: 80', SEP,
    '+25% to Fire Resistance (implicit)', SEP,
    '+63 to maximum Life', '+20 to Intelligence', '+31% to Fire Resistance', '+12% to Cold Resistance']],
  perfecto: ['anillo casi perfecto: nadie lo vende y se buscan parecidos', [
    'Item Class: Rings', 'Rarity: Rare', 'Doom Spiral', 'Ruby Ring', SEP, 'Requires: Level 80', SEP, 'Item Level: 82', SEP,
    '+119 to maximum Life', '18% increased Rarity of Items found', '+45% to Fire Resistance',
    '+45% to Cold Resistance', '+45% to Lightning Resistance', '+33 to Dexterity']],
  botas: ['botas con velocidad y resistencias', [
    'Item Class: Boots', 'Rarity: Rare', 'Gale Stride', 'Rawhide Boots', SEP, 'Evasion Rating: 60', SEP, 'Item Level: 75', SEP,
    '25% increased Movement Speed', '+85 to maximum Life', '+32% to Fire Resistance', '+28% to Lightning Resistance']],
  unico: ['objeto único', [
    'Item Class: Rings', 'Rarity: Unique', 'Dream Fragments', 'Sapphire Ring', SEP, 'Item Level: 70', SEP,
    '+25% to Cold Resistance (implicit)', SEP, 'You cannot be Chilled or Frozen']],
  divisa: ['divisa apilable: precio de poe.ninja', [
    'Item Class: Stackable Currency', 'Rarity: Currency', 'Orb of Alchemy', SEP, 'Stack Size: 15/20', SEP,
    'Upgrades a normal item to a rare item']],
};

function copy(text) {
  const cmds = { darwin: [['pbcopy']], win32: [['clip']] }[process.platform]
    || [['wl-copy'], ['xclip', '-selection', 'clipboard']];
  return cmds.some(([cmd, ...args]) => spawnSync(cmd, args, { input: text, stdio: ['pipe', 'ignore', 'ignore'] }).status === 0);
}

if (require.main === module) {
  const name = process.argv[2];
  if (!Object.hasOwn(ITEMS, name || '')) {
    console.log('Uso: npm run try -- <ejemplo>   (con la app abierta)\n');
    for (const [id, [about]] of Object.entries(ITEMS)) console.log(`  ${id.padEnd(9)} ${about}`);
    process.exit(name ? 1 : 0);
  }
  if (!copy(ITEMS[name][1].join('\n'))) { console.error('No se ha podido escribir en el portapapeles'); process.exit(1); }
  console.log(`Copiado «${name}»: la ventana debería aparecer junto al cursor.`);
}
module.exports = { ITEMS };
