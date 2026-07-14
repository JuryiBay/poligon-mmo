// Список конвертируемых ассетов Veloren (.vox → public/vox/*.json).
// off = пивот-офсет из RON-манифестов Veloren (в вокс-координатах Z-up).
// Скелетные привязки частей — в клиенте (src/scene/voxrigs.ts), из anim-крейта Veloren.
export const VOX_ROOT = process.env.VOX_ROOT
  ?? '/Users/tuc/projects/veloren-p7/bundle/assets/voxygen/voxel';

export const ASSETS = [
  // ── герой (человек, мужской) ──
  { id: 'hero-head', vox: 'figure/head/human/male.vox', off: [-7.0, -0.5, -2.0] },
  { id: 'hero-eyes', vox: 'figure/eyes/general/male_default-0.vox', off: [-4.0, 6.5, 0.0] }, // head off + (3,9,2)
  { id: 'hero-chest', vox: 'armor/boreal/chest.vox', off: [-7.0, -3.5, 2.0] },
  { id: 'hero-belt', vox: 'armor/boreal/belt.vox', off: [-4.0, -3.5, 2.0] },
  { id: 'hero-pants', vox: 'armor/boreal/pants.vox', off: [-5.0, -3.5, 0.0] },
  { id: 'hero-hand', vox: 'armor/boreal/hand.vox', off: [-2.0, -1.5, -2.5] },
  { id: 'hero-foot', vox: 'armor/boreal/foot.vox', off: [-2.5, -3.5, -2.0] },
  { id: 'hero-back', vox: 'armor/boreal/back.vox', off: [-5.0, -2.5, -13.0] },
  { id: 'hero-hat', vox: 'armor/boreal/hat.vox', off: [-4.0, -5.0, -4.0] },
  // запасной вид «без ватника» (стартовая одежда rugged)
  { id: 'hero-chest-rugged', vox: 'armor/rugged/chest.vox', off: [-7.0, -3.5, 2.0] },
  { id: 'hero-pants-rugged', vox: 'armor/rugged/pants.vox', off: [-5.0, -3.5, 0.0] },

  // ── волк ──
  { id: 'wolf-head', vox: 'npc/wolf/male/head.vox', off: [-5.0, 0.0, -3.5] },
  { id: 'wolf-neck', vox: 'npc/wolf/male/neck.vox', off: [-5.0, -2.0, -5.0] },
  { id: 'wolf-jaw', vox: 'npc/wolf/male/jaw.vox', off: [-2.0, 0.0, -1.0] },
  { id: 'wolf-torso-front', vox: 'npc/wolf/male/torso_front.vox', off: [-5.0, -13.0, -5.0] },
  { id: 'wolf-torso-back', vox: 'npc/wolf/male/torso_back.vox', off: [-4.0, -11.0, -5.0] },
  { id: 'wolf-ears', vox: 'npc/wolf/male/ears.vox', off: [-5.0, -1.0, 0.0] },
  { id: 'wolf-tail', vox: 'npc/wolf/male/tail.vox', off: [-2.0, -13.0, -3.5] },
  { id: 'wolf-leg-f', vox: 'npc/wolf/male/leg_fr.vox', off: [-2.0, -3.5, -4.0] },
  { id: 'wolf-leg-b', vox: 'npc/wolf/male/leg_br.vox', off: [-1.5, -3.5, -3.5] },
  { id: 'wolf-foot-f', vox: 'npc/wolf/male/foot_fr.vox', off: [-1.5, -2.5, -10.0] },
  { id: 'wolf-foot-b', vox: 'npc/wolf/male/foot_br.vox', off: [-1.5, -2.5, -10.0] },

  // ── инструменты/оружие Veloren ──
  { id: 'tool-axe', vox: 'weapon/axe/axe/bronze-1h.vox', off: [-3.0, -4.0, -4.0] },
  { id: 'tool-spear', vox: 'weapon/spear/tidal_spear.vox', off: [-2.0, -2.0, -14.0] },
  { id: 'tool-bow', vox: 'weapon/bow/starter.vox', off: [-1.0, -3.0, -14.0] },
  { id: 'tool-arrow', vox: 'weapon/projectile/heavy-arrow.vox', off: [-1.0, -1.0, -7.0] },
];
