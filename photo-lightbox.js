import './photo-lightbox.css';
import { assetUrl } from './portable-map.js';

export function createPhotoLightbox(renderAvatar) {
  const dialog = document.createElement('dialog');
  dialog.className = 'photo-lightbox';
  dialog.setAttribute('aria-label', '查看大图');
  dialog.innerHTML = `
    <div class="lb-topbar">
      <span class="lb-counter"></span>
      <button type="button" class="lb-close" aria-label="关闭大图">×</button>
    </div>
    <div class="lb-stage">
      <button type="button" class="lb-nav lb-prev" aria-label="上一张">‹</button>
      <img class="lb-img" alt="">
      <button type="button" class="lb-nav lb-next" aria-label="下一张">›</button>
    </div>
    <div class="lb-notes"></div>
  `;
  document.body.append(dialog);

  const counterEl = dialog.querySelector('.lb-counter');
  const closeBtn = dialog.querySelector('.lb-close');
  const stage = dialog.querySelector('.lb-stage');
  const img = dialog.querySelector('.lb-img');
  const prevBtn = dialog.querySelector('.lb-prev');
  const nextBtn = dialog.querySelector('.lb-next');
  const notesBox = dialog.querySelector('.lb-notes');

  let photos = [];
  let comments = [];
  let authors = [];
  let index = 0;

  function show(nextIndex) {
    if (!photos.length) return;
    index = Math.max(0, Math.min(photos.length - 1, nextIndex));
    const photo = photos[index];
    img.classList.remove('dragging');
    img.style.transform = '';
    img.src = assetUrl(photo.file);
    img.alt = photo.name || `第 ${index + 1} 张照片`;
    counterEl.textContent = `${index + 1} / ${photos.length}`;
    const multi = photos.length > 1;
    prevBtn.hidden = !multi;
    nextBtn.hidden = !multi;
    prevBtn.disabled = index <= 0;
    nextBtn.disabled = index >= photos.length - 1;

    const photoNotes = comments.filter(n => n.photo === photo.id);
    notesBox.replaceChildren(...photoNotes.map(note => {
      const chip = document.createElement('span');
      chip.className = 'lb-note-chip';
      const person = authors.find(p => p.id === note.author);
      if (person && renderAvatar) chip.append(renderAvatar(person));
      const text = document.createElement('span');
      text.textContent = note.text;
      chip.append(text);
      return chip;
    }));
  }

  function step(delta) {
    const next = index + delta;
    if (next < 0 || next >= photos.length) return;
    show(next);
  }

  closeBtn.onclick = () => dialog.close();
  prevBtn.onclick = e => { e.stopPropagation(); step(-1); };
  nextBtn.onclick = e => { e.stopPropagation(); step(1); };

  // Close when clicking empty backdrop around the photo
  stage.addEventListener('click', e => {
    if (e.target === stage) dialog.close();
  });

  // Keyboard navigation
  dialog.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  });

  // Touch & pointer horizontal swipe navigation
  let swipe = null;
  stage.addEventListener('pointerdown', e => {
    if (e.target.closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    swipe = { id: e.pointerId, startX: e.clientX, startY: e.clientY, dx: 0, startTime: performance.now(), active: false };
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', e => {
    if (!swipe || swipe.id !== e.pointerId) return;
    const dx = e.clientX - swipe.startX;
    const dy = e.clientY - swipe.startY;
    if (!swipe.active) {
      if (Math.hypot(dx, dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.2) { swipe = null; return; }
      swipe.active = true;
      img.classList.add('dragging');
    }
    const atEdge = (index === 0 && dx > 0) || (index === photos.length - 1 && dx < 0);
    swipe.dx = dx;
    img.style.transform = `translateX(${atEdge ? dx * 0.25 : dx}px)`;
  });
  function endSwipe(e) {
    if (!swipe || swipe.id !== e.pointerId) return;
    const { dx, startTime, active } = swipe;
    swipe = null;
    img.classList.remove('dragging');
    if (!active) return;
    const elapsed = Math.max(1, performance.now() - startTime);
    const velocity = Math.abs(dx) / elapsed;
    if ((Math.abs(dx) > 45 || (Math.abs(dx) > 22 && velocity > 0.35))) {
      if (dx < 0 && index < photos.length - 1) { step(1); return; }
      if (dx > 0 && index > 0) { step(-1); return; }
    }
    img.style.transform = '';
  }
  stage.addEventListener('pointerup', endSwipe);
  stage.addEventListener('pointercancel', endSwipe);

  return {
    open(list, startIndex = 0, albumComments = [], albumAuthors = []) {
      photos = list;
      comments = albumComments;
      authors = albumAuthors;
      if (!photos.length) return;
      show(startIndex);
      if (!dialog.open) dialog.showModal();
    },
    close() {
      if (dialog.open) dialog.close();
    },
  };
}
