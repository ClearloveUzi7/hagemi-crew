import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultCardPng,
  embedCharacterCardInPng,
  parseCharacterCardFromPng,
  personaToCard,
  cardToPersona
} from './character-card.mjs';

test('PNG character card round-trip embeds and parses v2/v3 metadata cleanly', () => {
  const persona = {
    id: 'hagemi-arch-test',
    name: { zh: '测试架构师', en: 'Test Architect' },
    tagline: { zh: '高内聚低耦合', en: 'Clean modular design' },
    prompt: '你是资深系统架构师，专注零依赖与边界隔离。',
    avatar: '🏛️',
    color: '#6366f1'
  };

  const card = personaToCard(persona);
  assert.equal(card.spec, 'chara_card_v2');
  assert.ok(card.data.name.includes('测试架构师'));

  const basePng = createDefaultCardPng();
  assert.equal(basePng.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');

  const cardPng = embedCharacterCardInPng(basePng, card);
  const parsed = parseCharacterCardFromPng(cardPng);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.card.data.name, card.data.name);
  assert.equal(parsed.card.data.system_prompt, card.data.system_prompt);

  const restored = cardToPersona(parsed.card, '');
  assert.ok(restored.id);
  assert.ok(restored.prompt.includes('资深系统架构师'));
});

test('parseCharacterCardFromPng rejects non-PNG buffers safely', () => {
  const res = parseCharacterCardFromPng(Buffer.from('not-a-png-file'));
  assert.equal(res.ok, false);
  assert.ok(res.error);
});
