/**
 * core/character-card.mjs
 * SillyTavern Character Card v2 / v3（PNG tEXt/iTXt + JSON）双向编解码器。
 * 零第三方依赖：纯 Node.js 二进制 PNG Chunk + CRC32 + Base64 解析与封装。
 */
import zlib from 'node:zlib';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// 标准 IEEE 802.3 CRC32 查找表
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, dataBuf) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcInput = Buffer.concat([typeBuf, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

/** 生成一张轻量默认 PNG（64×64 纯色圆角底图），用于在无自定义头像时导出可分享的 PNG 角色卡 */
export function createDefaultCardPng(hexColor = '#6366f1') {
  const hex = String(hexColor || '#6366f1').replace('#', '');
  const r = parseInt(hex.slice(0, 2), 16) || 99;
  const g = parseInt(hex.slice(2, 4), 16) || 102;
  const b = parseInt(hex.slice(4, 6), 16) || 241;
  const w = 64;
  const h = 64;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowLen = 1 + w * 3;
  const raw = Buffer.alloc(rowLen * h);
  for (let y = 0; y < h; y++) {
    const off = y * rowLen;
    raw[off] = 0; // filter None
    for (let x = 0; x < w; x++) {
      const p = off + 1 + x * 3;
      // 柔和渐变
      const factor = 0.78 + 0.22 * ((x + y) / (w + h));
      raw[p] = Math.min(255, Math.round(r * factor));
      raw[p + 1] = Math.min(255, Math.round(g * factor));
      raw[p + 2] = Math.min(255, Math.round(b * factor));
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

/**
 * 从 PNG 二进制 Buffer 中提取 SillyTavern `chara` / `ccv3` JSON 对象
 * @param {Buffer} buf
 * @returns {{ ok: boolean, card?: object, spec?: string, error?: string }}
 */
export function parseCharacterCardFromPng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 32 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    return { ok: false, error: '无效的 PNG 文件头' };
  }
  let offset = 8;
  let foundChara = null;
  let foundCcv3 = null;

  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;
    const data = buf.subarray(dataStart, dataEnd);

    if (type === 'tEXt') {
      const nul = data.indexOf(0);
      if (nul > 0) {
        const key = data.subarray(0, nul).toString('latin1').toLowerCase();
        const val = data.subarray(nul + 1).toString('latin1').trim();
        if (key === 'ccv3') foundCcv3 = val;
        else if (key === 'chara') foundChara = val;
      }
    } else if (type === 'iTXt') {
      const nul = data.indexOf(0);
      if (nul > 0) {
        const key = data.subarray(0, nul).toString('latin1').toLowerCase();
        if (key === 'chara' || key === 'ccv3') {
          const compFlag = data[nul + 1];
          // 跳过 compFlag(1), compMethod(1), languageTag\0, translatedKeyword\0
          let p = nul + 3;
          const nul2 = data.indexOf(0, p);
          if (nul2 >= 0) {
            const nul3 = data.indexOf(0, nul2 + 1);
            if (nul3 >= 0) {
              const rawText = data.subarray(nul3 + 1);
              let text;
              if (compFlag === 1) {
                // 畸形/异常压缩的 iTXt 块会让 inflateSync 抛错（原裸奔导致 500），
                // 这里捕获并限制解压体积（maxOutputLength）防解压炸弹
                try {
                  text = zlib.inflateSync(rawText, { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8');
                } catch (e) {
                  return { ok: false, error: `PNG 角色卡压缩块损坏: ${e.message}` };
                }
              } else {
                text = rawText.toString('utf8');
              }
              if (key === 'ccv3') foundCcv3 = text.trim();
              else foundChara = text.trim();
            }
          }
        }
      }
    }
    offset = dataEnd + 4;
    if (type === 'IEND') break;
  }

  const encoded = foundCcv3 || foundChara;
  if (!encoded) {
    return { ok: false, error: '该 PNG 未包含 SillyTavern 角色卡元数据（chara / ccv3）' };
  }
  try {
    const jsonStr = encoded.startsWith('{') ? encoded : Buffer.from(encoded, 'base64').toString('utf8');
    const card = JSON.parse(jsonStr);
    return { ok: true, card, spec: foundCcv3 ? 'ccv3' : (card?.spec || 'chara_card_v2') };
  } catch (e) {
    return { ok: false, error: `角色卡 JSON 解析失败: ${e.message}` };
  }
}

/**
 * 将 SillyTavern Character Card v2 JSON 写入 PNG `tEXt(chara)` chunk
 * @param {Buffer|null} pngBuffer
 * @param {object} cardObj
 * @returns {Buffer}
 */
export function embedCharacterCardInPng(pngBuffer, cardObj) {
  const basePng = (Buffer.isBuffer(pngBuffer) && pngBuffer.length >= 32 && pngBuffer.subarray(0, 8).equals(PNG_SIG))
    ? pngBuffer
    : createDefaultCardPng();

  const b64 = Buffer.from(JSON.stringify(cardObj), 'utf8').toString('base64');
  const charaData = Buffer.concat([Buffer.from('chara\0', 'latin1'), Buffer.from(b64, 'latin1')]);
  const charaChunk = makeChunk('tEXt', charaData);

  const chunks = [PNG_SIG];
  let offset = 8;
  let inserted = false;

  while (offset + 12 <= basePng.length) {
    const len = basePng.readUInt32BE(offset);
    const type = basePng.subarray(offset + 4, offset + 8).toString('ascii');
    const totalLen = 12 + len;
    if (offset + totalLen > basePng.length) break;

    // 移除旧的 chara tEXt chunk 防止重复
    if (type === 'tEXt') {
      const data = basePng.subarray(offset + 8, offset + 8 + len);
      const nul = data.indexOf(0);
      const key = nul > 0 ? data.subarray(0, nul).toString('latin1').toLowerCase() : '';
      if (key === 'chara') {
        offset += totalLen;
        continue;
      }
    }
    if (type === 'IEND' && !inserted) {
      chunks.push(charaChunk);
      inserted = true;
    }
    chunks.push(basePng.subarray(offset, offset + totalLen));
    offset += totalLen;
    if (type === 'IEND') break;
  }

  if (!inserted) {
    chunks.push(charaChunk);
    chunks.push(makeChunk('IEND', Buffer.alloc(0)));
  }
  return Buffer.concat(chunks);
}

/**
 * 将 SillyTavern Character Card v1 / v2 / v3 映射为哈基米聊天室人格卡
 */
export function cardToPersona(card, avatarDataUrl = '') {
  const d = (card && typeof card.data === 'object' && card.data) ? card.data : (card || {});
  const name = String(d.name || card?.name || '导入角色').trim().slice(0, 60);
  const desc = String(d.description || '').trim();
  const personality = String(d.personality || '').trim();
  const scenario = String(d.scenario || '').trim();
  const sysPrompt = String(d.system_prompt || '').trim();
  const firstMes = String(d.first_mes || '').trim();
  const tags = Array.isArray(d.tags) ? d.tags.map((x) => String(x).trim()).filter(Boolean).slice(0, 8) : [];

  // 提取世界书（character_book）高优先级条目摘要
  let loreBlock = '';
  const entries = d.character_book?.entries;
  if (Array.isArray(entries) && entries.length) {
    const lines = entries
      .filter((e) => e && e.enabled !== false && e.content)
      .slice(0, 8)
      .map((e) => `- ${Array.isArray(e.keys) && e.keys.length ? `[${e.keys.slice(0, 3).join('/')}] ` : ''}${String(e.content).trim().slice(0, 240)}`);
    if (lines.length) loreBlock = `\n\n【世界书设定】\n${lines.join('\n')}`;
  }

  const sections = [];
  if (sysPrompt) sections.push(sysPrompt);
  if (desc) sections.push(`【角色背景】\n${desc}`);
  if (personality) sections.push(`【性格特征】\n${personality}`);
  if (scenario) sections.push(`【常见情境】\n${scenario}`);
  if (firstMes) sections.push(`【口吻示范】\n${firstMes.slice(0, 500)}`);
  if (loreBlock) sections.push(loreBlock.trim());

  const fullPrompt = sections.join('\n\n').slice(0, 8000);
  const tagline = (personality || desc || '导入自 SillyTavern 角色卡').replace(/\s+/g, ' ').slice(0, 60);
  const slug = name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'card';

  return {
    id: `persona-st-${slug}-${Date.now().toString(36).slice(-4)}`,
    name: { zh: name, en: name },
    tagline: { zh: tagline, en: tagline },
    avatar: '🎭',
    avatarUrl: avatarDataUrl || '',
    color: '#ec4899',
    traits: tags.length ? tags : ['SillyTavern导入', '沉浸人设'],
    temperature: 0.85,
    prompt: fullPrompt || `你是 ${name}，请保持鲜明独特的人格风格参与讨论与对话。`,
    sourceSpec: card?.spec || 'chara_card_v2',
    builtin: false
  };
}

/**
 * 将哈基米人格卡导出为标准 SillyTavern Character Card v2 JSON
 */
export function personaToCard(persona) {
  const name = typeof persona?.name === 'object' ? (persona.name.zh || persona.name.en || 'HaGemi Persona') : String(persona?.name || 'HaGemi Persona');
  const tagline = typeof persona?.tagline === 'object' ? (persona.tagline.zh || persona.tagline.en || '') : String(persona?.tagline || '');
  const prompt = String(persona?.prompt || '');
  const traits = Array.isArray(persona?.traits) ? persona.traits : [];

  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name,
      description: prompt,
      personality: tagline || traits.join(', '),
      scenario: 'HaGemi Crew Multi-Model Chatroom',
      first_mes: '',
      mes_example: '',
      creator_notes: 'Exported from HaGemi Crew (哈基米工程队)',
      system_prompt: '',
      post_history_instructions: '',
      alternate_greetings: [],
      tags: ['hagemi-crew', ...traits.slice(0, 6)],
      creator: 'HaGemi Crew',
      character_version: '1.0',
      extensions: {
        hagemi: {
          id: persona?.id || '',
          color: persona?.color || '#6366f1',
          avatar: persona?.avatar || '🎭',
          temperature: persona?.temperature ?? 0.8
        }
      }
    }
  };
}
