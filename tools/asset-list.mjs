// Список конвертируемых ассетов Veloren (.vox → public/vox/*.json).
// off = пивот-офсет из RON-манифестов Veloren (в вокс-координатах Z-up).
// Скелетные привязки частей — в клиенте (src/scene/voxrigs.ts), из anim-крейта Veloren.
export const VOX_ROOT = process.env.VOX_ROOT
  ?? '/Users/tuc/projects/veloren-p7/bundle/assets/voxygen/voxel';

export const ASSETS = [
  // ── герой (человек, мужской) ──
  { id: 'hero-head', vox: 'figure/head/human/male.vox', off: [-7.0, -0.5, -2.0] },
  { id: 'hero-eyes', vox: 'figure/eyes/general/male_default-0.vox', off: [-4.0, 8.0, 0.0] }, // head off + (3,9,2)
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
  // ── медведь ──
  { id: 'bear-head', vox: 'npc/bear/male/head.vox', off: [-5.5, 0.0, -5.0] },
  { id: 'bear-neck', vox: 'npc/bear/male/neck.vox', off: [-4.5, -1.5, -5.5] },
  { id: 'bear-jaw', vox: 'npc/bear/male/jaw.vox', off: [-2.5, 0.0, -1.0] },
  { id: 'bear-torso-front', vox: 'npc/bear/male/torso_front.vox', off: [-6.5, -12.0, -7.5] },
  { id: 'bear-torso-back', vox: 'npc/bear/male/torso_back.vox', off: [-5.5, -12.0, -7.0] },
  { id: 'bear-ears', vox: 'npc/bear/male/ears.vox', off: [-4.5, -1.0, 0.0] },
  { id: 'bear-tail', vox: 'npc/bear/male/tail.vox', off: [-2.5, -5.0, -3.5] },
  { id: 'bear-leg-f', vox: 'npc/bear/male/leg_fr.vox', off: [-2.0, -3.5, -4.5] },
  { id: 'bear-leg-b', vox: 'npc/bear/male/leg_br.vox', off: [-2.0, -3.5, -5.0] },
  { id: 'bear-foot-f', vox: 'npc/bear/male/foot_fr.vox', off: [-3.0, -4.5, -7.0] },
  { id: 'bear-foot-b', vox: 'npc/bear/male/foot_br.vox', off: [-2.5, -4.0, -6.0] },
  // ── олень ──
  { id: 'deer-head', vox: 'npc/deer/male/head.vox', off: [-6.0, -5.0, 0.0] },
  { id: 'deer-neck', vox: 'npc/deer/male/neck.vox', off: [-3.0, -2.0, -4.0] },
  { id: 'deer-jaw', vox: 'npc/deer/male/jaw.vox', off: [-1.0, 0.0, -0.5] },
  { id: 'deer-torso-front', vox: 'npc/deer/male/torso_front.vox', off: [-4.0, -9.0, -4.0] },
  { id: 'deer-torso-back', vox: 'npc/deer/male/torso_back.vox', off: [-4.0, -10.0, -3.5] },
  { id: 'deer-tail', vox: 'npc/deer/male/tail.vox', off: [-2.0, -2.0, 0.0] },
  { id: 'deer-leg-f', vox: 'npc/deer/male/leg_fr.vox', off: [-1.5, -2.5, -3.5] },
  { id: 'deer-leg-b', vox: 'npc/deer/male/leg_br.vox', off: [-2.0, -2.5, -4.0] },
  { id: 'deer-foot-f', vox: 'npc/deer/male/foot_fr.vox', off: [-1.0, -1.0, -8.0] },
  { id: 'deer-foot-b', vox: 'npc/deer/male/foot_br.vox', off: [-1.0, -2.0, -9.0] },
  // ── кабан (small-схема) ──
  { id: 'boar-head', vox: 'npc/boar/male/head.vox', off: [-4.5, 0.0, -5.0] },
  { id: 'boar-chest', vox: 'npc/boar/male/chest.vox', off: [-4.5, -7.5, -5.5] },
  { id: 'boar-tail', vox: 'npc/boar/male/tail.vox', off: [-1.5, -5.0, -7.0] },
  { id: 'boar-foot-f', vox: 'npc/boar/male/foot_fr.vox', off: [-1.5, -2.5, -4.0] },
  { id: 'boar-foot-b', vox: 'npc/boar/male/foot_br.vox', off: [-1.5, -2.0, -7.0] },
  // ── лиса (small-схема: тело+голова+лапки+хвост) ──
  { id: 'fox-head', vox: 'npc/fox/male/head.vox', off: [-4.5, 0.0, -3.5] },
  { id: 'fox-chest', vox: 'npc/fox/male/chest.vox', off: [-2.5, -5.5, -2.5] },
  { id: 'fox-tail', vox: 'npc/fox/male/tail.vox', off: [-1.5, -11.0, -6.0] },
  { id: 'fox-foot-f', vox: 'npc/fox/male/foot_fr.vox', off: [-1.0, -2.0, -2.5] },
  { id: 'fox-foot-b', vox: 'npc/fox/male/foot_br.vox', off: [-1.0, -2.0, -5.0] },
  // ── одежда-gear и новый контент ──
  { id: 'hero-sandal', vox: 'armor/misc/foot/cloth_sandal.vox', off: [-2.5, -3.5, -2.0] },
  { id: 'tool-sword', vox: 'weapon/sword/starter_1h.vox', off: [-1.5, -2.0, -11.0] },
  // кролик (small)
  { id: 'rabbit-head', vox: 'npc/rabbit/male/head.vox', off: [-3.5, 0.0, -3.0] },
  { id: 'rabbit-chest', vox: 'npc/rabbit/male/chest.vox', off: [-2.5, -5.5, -3.0] },
  { id: 'rabbit-tail', vox: 'npc/rabbit/male/tail.vox', off: [-1.5, -2.0, -1.0] },
  { id: 'rabbit-foot-f', vox: 'npc/rabbit/male/foot_fr.vox', off: [-1.5, 0.0, -2.0] },
  { id: 'rabbit-foot-b', vox: 'npc/rabbit/male/foot_br.vox', off: [-1.5, -3.0, -4.0] },
  // енот (small)
  { id: 'raccoon-head', vox: 'npc/raccoon/male/head.vox', off: [-5.0, 0.0, -4.0] },
  { id: 'raccoon-chest', vox: 'npc/raccoon/male/chest.vox', off: [-4.0, -6.0, -3.5] },
  { id: 'raccoon-tail', vox: 'npc/raccoon/male/tail.vox', off: [-2.0, -11.0, -2.5] },
  { id: 'raccoon-foot-f', vox: 'npc/raccoon/male/foot_fr.vox', off: [-1.5, -2.0, -5.5] },
  { id: 'raccoon-foot-b', vox: 'npc/raccoon/male/foot_br.vox', off: [-2.0, -2.5, -6.0] },
];
