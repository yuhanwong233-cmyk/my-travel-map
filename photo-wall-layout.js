import justifiedLayout from 'justified-layout';

const gap = 9;

// Choose breaks for the entire album so an early row cannot leave a stranded last tile.
function balancedRows(ratios, width) {
  const count = ratios.length;
  const target = ratios.every(ratio => ratio < 1)
    ? Math.min(255, width * 0.72)
    : Math.min(220, width * 0.5);
  const cost = Array(count + 1).fill(Infinity);
  const endOfRow = Array(count);
  cost[count] = 0;
  for (let start = count - 1; start >= 0; start--) {
    let sum = 0;
    const lead = start === 0 && ratios[start] >= 1.25;
    const ideal = lead ? Math.min(300, width * 0.72) : target;
    for (let end = start; end < Math.min(start + 4, count); end++) {
      sum += ratios[end];
      const height = (width - gap * (end - start)) / sum;
      if (height <= 0) break;
      const size = end - start + 1;
      const penalty = size * Math.log(height / ideal) ** 2;
      const score = penalty + cost[end + 1];
      if (score < cost[start]) {
        cost[start] = score;
        endOfRow[start] = end + 1;
      }
    }
  }

  const boxes = [];
  let top = 0;
  for (let start = 0; start < count; start = endOfRow[start]) {
    const row = ratios.slice(start, endOfRow[start]);
    const gutters = gap * (row.length - 1);
    const sum = row.reduce((a, b) => a + b, 0);
    // A single tall strip can be much taller than the bubble. Center it at a readable size.
    const height = Math.min((width - gutters) / sum, Math.max(320, target * 1.8));
    let left = (width - height * sum - gutters) / 2;
    for (const ratio of row) {
      boxes.push({left, top, width:height * ratio, height});
      left += height * ratio + gap;
    }
    top += height + gap;
  }
  return {boxes, containerHeight:top - gap};
}

export function mountPhotoLayout(gallery, preferredLayout = () => 'auto') {
  // Observe tiles inside this album's own scroller. Native lazy loading can fetch
  // an entire short collage well before the user scrolls to its last row.
  if ('IntersectionObserver' in window) {
    const near = new IntersectionObserver(entries => {
      for (const {target,isIntersecting} of entries) {
        if (!isIntersecting) continue;
        near.unobserve(target);
        const image = target.firstElementChild;
        if (!gallery.contains(target) || !image?.dataset.src) continue;
        image.src = image.dataset.src;
        delete image.dataset.src;
      }
    }, {root:gallery.parentElement,rootMargin:'160px 0px'});
    new MutationObserver(records => {
      for (const {addedNodes,removedNodes} of records) {
        for (const tile of removedNodes) if (tile.nodeType===1) near.unobserve(tile);
        for (const tile of addedNodes) if (tile.firstElementChild?.dataset.src) near.observe(tile);
      }
    }).observe(gallery,{childList:true});
  }
  let lastWidth = 0;

  function arrange() {
    const tiles = Array.from(gallery.children);
    const ratios = tiles.map(tile => {
      const image = tile.firstElementChild;
      const width = Number(image.getAttribute('width')) || image.naturalWidth;
      const height = Number(image.getAttribute('height')) || image.naturalHeight;
      return width > 0 && height > 0 ? width / height : 1;
    });
    const portraitsOnly = ratios.length > 0 && ratios.every(ratio => ratio < 1);
    const mode = preferredLayout();
    const layout = mode === 'auto' ? 'justified' : mode;
    const previous = gallery.dataset.wallLayout;
    gallery.dataset.wallLayout = layout;
    lastWidth = gallery.clientWidth;
    if (layout !== 'justified' || !tiles.length) {
      gallery.style.height = '';
      gallery.style.setProperty('--wall-unit', Math.max(1, (lastWidth - 2 * gap) / 3) + 'px');
      if (previous === 'justified') {
        for (const tile of tiles) {
          for (const prop of ['left', 'top', 'width', 'height']) tile.style.removeProperty(prop);
        }
      }
      return;
    }
    if (lastWidth <= gap) return;
    const targetRowHeight = portraitsOnly
      ? (lastWidth - gap) / (2 * Math.max(...ratios))
      : Math.min(195, lastWidth * .45);
    const geometry = mode === 'auto' ? balancedRows(ratios, lastWidth) : justifiedLayout(ratios, {
      containerWidth: lastWidth, containerPadding: 0, boxSpacing: gap, targetRowHeight,
    });
    gallery.style.height = geometry.containerHeight + 'px';
    geometry.boxes.forEach(({ left, top, width, height }, i) => {
      Object.assign(tiles[i].style, {
        left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px',
      });
    });
  }
  new ResizeObserver(() => {
    if (gallery.clientWidth !== lastWidth) arrange();
  }).observe(gallery);
  return arrange;
}
