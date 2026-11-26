const dialog = document.querySelector('#download-dialog');
let lastTrigger;
document.querySelectorAll('[data-download]').forEach(button => button.addEventListener('click', () => {
  lastTrigger = button;
  dialog.showModal();
}));
document.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close(); } });
dialog.addEventListener('close', () => lastTrigger?.focus());

const greetings = ['今天也要一起摸鱼吗？', '收到！今天由我来陪你。', '先喝口水，再继续发光。', '你负责认真，我负责可爱。'];
let greetingIndex = 0;
document.querySelectorAll('[data-hello]').forEach(button => button.addEventListener('click', () => {
  const bubble = document.querySelector('[data-greeting]');
  if (bubble) { bubble.setAttribute('role', 'status'); bubble.textContent = greetings[++greetingIndex % greetings.length]; }
}));

document.querySelectorAll('[data-character]').forEach(button => button.addEventListener('click', () => {
  const slug = button.dataset.character;
  document.querySelectorAll('[data-character]').forEach(other => other.setAttribute('aria-pressed', String(other === button)));
  const stage = document.querySelector('[data-character-stage]');
  const sprite = stage.querySelector('.doro');
  const image = stage.querySelector('img');
  sprite.hidden = slug !== 'doro';
  image.hidden = slug === 'doro';
  if (slug !== 'doro') { image.src = `./assets/community-pets/${slug}/${slug}-idle-transparent.gif`; image.alt = button.dataset.name + ' 桌面玩伴'; }
  document.querySelector('[data-character-name]').textContent = button.dataset.name;
  const prompt = document.querySelector('[data-greeting]');
  prompt.setAttribute('role', 'status');
  prompt.textContent = `${button.dataset.name} 已加入小队。下一站，你的桌面。`;
}));
