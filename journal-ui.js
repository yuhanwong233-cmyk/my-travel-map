import './journal-ui.css';

const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
export function nicknameTail(name) {
  const trimmed = name.trim();
  if (segmenter) return Array.from(segmenter.segment(trimmed)).at(-1)?.segment ?? '';
  return Array.from(trimmed).at(-1) ?? '';
}

// Keep a single form value for submission, native validation, and keyboard navigation.
export function journalChoices(select, portraitFor) {
  const field = select.parentElement;
  const group = document.createElement('div');
  group.className = 'journal-choices';
  group.setAttribute('role','group');
  group.setAttribute('aria-label',field.firstChild.textContent.trim());
  const label = document.createElement('span');
  label.className = 'journal-field-name';
  label.textContent = group.getAttribute('aria-label');
  const container = document.createElement('div');
  container.className = 'journal-field';
  field.replaceWith(container);
  container.append(label,select,group);
  select.hidden = true;
  const buttons = [];
  function sync() {
    buttons.forEach((btn,i)=>btn.setAttribute('aria-pressed',String(select.selectedIndex===i)));
  }
  Array.from(select.options).forEach((option,i)=>{
    const btn = document.createElement('button');
    btn.type='button';
    const image = portraitFor(option.value);
    if(image) btn.append(image);
    else if(select.name==='preset'){
      const monogram=document.createElement('span');
      monogram.className='journal-monogram';
      const nickname=select.form.elements.nickname;
      const preview=()=>{monogram.textContent=nicknameTail(nickname.value) || '字';};
      nickname.addEventListener('input',preview);
      select.addEventListener('change',preview);
      preview();
      monogram.setAttribute('aria-hidden','true');btn.append(monogram);
    }
    btn.append(select.name==='preset' && !option.value ? '昵称尾字' : option.text);
    btn.onclick=()=>{
      select.selectedIndex=i;
      select.dispatchEvent(new Event('change',{bubbles:true}));
    };
    buttons.push(btn);group.append(btn);
  });
  select.addEventListener('change',sync);
  sync();
}

export function journalFileField(input, caption) {
  const label = input.parentElement;
  const face = document.createElement('span');
  face.className = 'journal-file-face';
  const icon = document.createElement('span');
  icon.className='journal-file-plus';icon.textContent='+';icon.setAttribute('aria-hidden','true');
  const text = document.createElement('span');
  text.textContent=caption;
  face.append(icon,text);
  // The native picker covers the label, keeping file selection and focus accessible.
  input.setAttribute('aria-label',caption);
  label.className='journal-file';
  label.replaceChildren(input,face);
  const samples = document.createElement('span');
  samples.className='journal-samples';
  face.prepend(samples);
  let revision=0;
  input.addEventListener('change',()=>{
    const files=input.files, generation=++revision;
    samples.replaceChildren();
    for (const file of Array.from(files).slice(0,3)){
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=64;samples.append(canvas);
      createImageBitmap(file).then(bitmap=>{
        if(generation===revision){
          const size=Math.min(bitmap.width,bitmap.height);
          canvas.getContext('2d').drawImage(bitmap,(bitmap.width-size)/2,(bitmap.height-size)/2,size,size,0,0,64,64);
        }
        bitmap.close();
      }).catch(()=>canvas.remove());
    }
    text.textContent=files.length>1 ? '已选 '+files.length+' 张照片' : files[0]?.name || caption;
    icon.textContent=files.length?'✓':'+';
  });
}

// The outer bubble owns the animated transform. Only this inner viewport scrolls.
export function journalViewport(gallery) {
  const frame=document.createElement('div'), viewport=document.createElement('div');
  frame.className='journal-photo-window';viewport.className='journal-photo-viewport';
  viewport.setAttribute('role','region');
  viewport.setAttribute('aria-label','旅行照片');
  viewport.tabIndex=0;
  gallery.replaceWith(frame);frame.append(viewport);viewport.append(gallery);
  let spans=[];
  function updateEdges(){
    const top=viewport.scrollTop-gallery.offsetTop;
    const cutsPhoto=edge=>spans.some(([start,end])=>start+1<edge && edge<end-1);
    frame.toggleAttribute('data-above',cutsPhoto(top));
    frame.toggleAttribute('data-below',cutsPhoto(top+viewport.clientHeight));
  }
  function measurePhotos(){
    spans=Array.from(gallery.children,photo=>[photo.offsetTop,photo.offsetTop+photo.offsetHeight]);
    frame.style.setProperty('--photo-edge-width',gallery.offsetWidth+'px');
    updateEdges();
  }
  viewport.addEventListener('scroll',updateEdges,{passive:true});
  new MutationObserver(measurePhotos).observe(gallery,{childList:true});
  const observer=new ResizeObserver(measurePhotos);
  observer.observe(viewport);observer.observe(gallery);
  return viewport;
}

const toolPaths={
  person:'M5 18q.7-5.3 5.4-5.6 2.1 0 3.5 1.1 M8.1 8.3c-.1-4.1 5.9-4.3 6.1-.7.3 4.8-5.9 5.2-6.1.7Z M18.5 12.1l-.2 7 M15.2 15.6q3.5-.3 6.3-.2',
  add:'M3.9 7.1q4.9-.5 10.3-.3 M20.1 12.1l-.1 7q-7.1.1-15.9.4L3.9 7.1 M5.5 16.9l4.1-4.7 3.2 3 2-1.8 3.2 3.4 M18.5 3.7l-.2 6.7 M15.4 7l6.4-.3',
  comment:'M4 6.2Q11 5.4 19.3 6q1.5.2 1.4 2.1l-.4 7.6q-.2 1.1-1.6 1.1l-6 .2-4.5 3.3.3-3.4-3.7-.2Q3.5 12 4 6.2Z M7.4 10.2l9.2-.2 M7.6 13.1l5.9-.1',
  trash:'M4.6 7.7q7.1-.5 15.4-.4 M9.6 6.8l.6-2.2 4.3-.2.9 2.4 M6.7 10l.9 9.8q3.7.8 9 .1l1.3-10 M10.2 11.5l.4 5.6 M14.5 11.4l-.3 5.9',
  cancel:'M6.9 6.8q4.5 5 10.5 10.4 M17.5 6.4l-10.6 11',
  done:'M4.9 12.8l4.5 4.6q5.1-5.1 10-11',
  hideNotes:'M3.5 12.2Q12 5.6 20.5 12.2Q12 18.6 3.5 12.2Z M9.6 12.1a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0 -4.8 0 M4.6 19.1L19.4 4.9',
  showNotes:'M3.5 12.2Q12 5.6 20.5 12.2Q12 18.6 3.5 12.2Z M9.6 12.1a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0 -4.8 0',
};
export function toolIcon(button,icon,caption,label){
  button.setAttribute('aria-label',label);
  button.innerHTML='<span class="journal-tool-picture"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+toolPaths[icon]+'"/></svg></span><span>'+caption+'</span>';
}

export function journalInk(dialog) {
  let weight=80;
  try {
    const cached=Number(localStorage.getItem('open-friendship-map.journal-lab.ink-percent'));
    if(cached>=50 && cached<=150)weight=cached;
  }catch{}
  dialog.style.setProperty('--journal-ink-scale',String(weight/100));
}
