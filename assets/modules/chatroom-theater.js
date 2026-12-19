/* assets/modules/chatroom-theater.js — Zero-dep Web Speech podcast mode + mood micro-expression extraction */
(function () {
  let podcastOn = false;
  const MOOD_EMOJI = { curious: '🧐', sharp: '⚡', happy: '✨', alert: '🚨', warm: '🍵', thinking: '💭' };

  function extractMood(text) {
    const s = String(text || '');
    const m = s.match(/<!--\s*mood:([a-z]+)\s*-->/i);
    if (!m) return { mood: '', emoji: '', cleanText: s };
    const key = m[1].toLowerCase();
    return { mood: key, emoji: MOOD_EMOJI[key] || '', cleanText: s.replace(m[0], '').trim() };
  }

  function cleanForSpeech(text) {
    const s = String(text || '');
    const codePlaceholder = /[\u4e00-\u9fa5]/.test(s) ? '（此处为代码块）' : ' (code block omitted) ';
    return s
      .replace(/```[\s\S]*?```/g, codePlaceholder)
      .replace(/<think>[\s\S]*?<\/think>/g, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/[#>*_`~]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function speakMessage(text, memberIndex = 0) {
    if (!podcastOn) return;
    if (typeof window.speechSynthesis === 'undefined' || typeof window.SpeechSynthesisUtterance === 'undefined') return;
    const clean = cleanForSpeech(text);
    if (!clean) return;
    try {
      const u = new SpeechSynthesisUtterance(clean.slice(0, 260));
      u.lang = /[\u4e00-\u9fa5]/.test(clean) ? 'zh-CN' : 'en-US';
      u.pitch = 0.88 + (Math.abs(Number(memberIndex) || 0) % 5) * 0.1;
      u.rate = 1.05 + (Math.abs(Number(memberIndex) || 0) % 3) * 0.06;
      window.speechSynthesis.speak(u);
    } catch { /* Web Speech optional */ }
  }

  function stopSpeaking() {
    if (typeof window.speechSynthesis !== 'undefined') {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  }

  function setPodcastEnabled(flag) {
    podcastOn = Boolean(flag);
    if (!podcastOn) stopSpeaking();
    return podcastOn;
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('beforeunload', stopSpeaking);
  }

  window.HaGemiTheater = {
    extractMood,
    speakMessage,
    stopSpeaking,
    setPodcastEnabled,
    isPodcastOn: () => podcastOn
  };
})();
