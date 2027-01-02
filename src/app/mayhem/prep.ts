import type { Champion } from '../../logic/pykeLogic';

// Editorial examples. Each pairs an item core with one possible augment.
const examples = {
  Mage: [
    ['Spell burst', 'Shadowflame · Rabadon’s Deathcap', 'jeweled_gauntlet', 'Ability power raises spell damage, and Jeweled Gauntlet lets abilities critically strike.'],
    ['Sustained magic', 'Liandry’s Torment · Riftmaker', 'recursion', 'Ability haste helps refresh the burn while Riftmaker rewards longer fights.'],
  ],
  Tank: [
    ['Health scaling', 'Heartsteel · Warmog’s Armor', 'goliath', 'Goliath amplifies the health from both items. This core has little resistance to percentage-health damage.'],
    ['Close combat', 'Sunfire Aegis · Unending Despair', 'heavy_hitter', 'Both items reward staying close, where basic attacks can convert bonus health into damage.'],
  ],
  Fighter: [
    ['Repeated trades', 'Sundered Sky · Black Cleaver', 'recursion', 'Shorter cooldowns help physical abilities stack armor reduction across several trades.'],
    ['Durability', 'Sterak’s Gage · Titanic Hydra', 'goliath', 'Extra health supports both the emergency shield and Titanic Hydra’s attack damage.'],
  ],
  Assassin: [
    ['Armor penetration', 'Youmuu’s Ghostblade · Opportunity', 'thread_the_needle', 'Percentage penetration complements the flat armor penetration from lethality.'],
    ['Spell rotations', 'Axiom Arc · Edge of Night', 'ultimate_recursion', 'Ultimate haste shortens the wait between fights, while the spell shield protects an approach.'],
  ],
  Marksman: [
    ['Critical strikes', 'Infinity Edge · Phantom Dancer', 'blunt_force', 'The extra attack damage scales with critical strikes, while Phantom Dancer adds attack speed.'],
    ['On-hit effects', 'Blade of the Ruined King · Guinsoo’s Rageblade', 'deft', 'Extra attack speed applies on-hit damage more often, especially against high-health targets.'],
  ],
  Support: [
    ['Team sustain', 'Moonstone Renewer · Dawncore', 'first_aid_kit', 'Stronger heals and shields complement Moonstone’s ability to reach another ally.'],
    ['Ally buffs', 'Ardent Censer · Staff of Flowing Water', 'recursion', 'Shorter cooldowns help frequent heals or shields maintain buffs on allies.'],
  ],
};

export function prepExamples(champion: Champion) {
  const { id, tags } = champion;
  if (['Pyke', 'Qiyana'].includes(id)) return examples.Assassin;
  if (['Senna', 'Belveth', 'MasterYi', 'Nilah', 'Tryndamere', 'Yasuo', 'Yone'].includes(id)) return examples.Marksman;
  if (['Rakan', 'Taric', 'Thresh'].includes(id)) return examples.Tank;
  if (['Akali', 'Diana', 'Ekko', 'Elise', 'Evelynn', 'Fizz', 'Gragas', 'Gwen', 'Kassadin', 'Katarina',
    'Leblanc', 'Lillia', 'Mordekaiser', 'Morgana', 'Nidalee', 'Rumble', 'Teemo', 'Zilean'].includes(id)) return examples.Mage;
  return examples[tags[0] as keyof typeof examples] ?? [];
}
