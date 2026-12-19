// The visit name is editable independently of the horse's identity. Only a
// deliberate choice or a follow-up can reuse an existing record.
export function horseField(formId, escape, name = "") {
  const id = formId + "-horses";
  return `<div class="horse-picker"><label>马匹名称 / 编号<input name="horse_name" id="horse-name"
    role="combobox" aria-autocomplete="list" aria-controls="${id}" aria-expanded="false" autocomplete="off"
    required maxlength="80" placeholder="例如：追风 或 H-001" value="${escape(name)}"></label>
    <div class="horse-options" role="listbox" aria-label="已有马匹" id="${id}" hidden></div>
    <div class="horse-binding" hidden><span aria-live="polite"></span><button type="button">解除关联</button></div></div>`;
}

export function bindHorse(form, {api, escape, dateText, record, followUp}) {
  const input = form.elements.horse_name;
  const list = form.querySelector(".horse-options");
  const bar = form.querySelector(".horse-binding");
  let link = {}, choices = [], active = -1, catalog, request;

  function close() {
    list.hidden = true;
    input.setAttribute("aria-expanded","false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  }

  function bind(next, text) {
    link = next;
    bar.hidden = !text;
    bar.firstElementChild.textContent = text || "";
    close();
  }

  function clear() {
    bind(record?.horse_id ? {horse_id:""} : {});
  }

  function choose(i) {
    const horse = choices[i];
    if (horse) {
      input.value = horse.name;
      bind({horse_id:horse.id}, "已关联 · " + horse.code);
    } else {
      bind(record ? {horse_id:""} : {});
    }
    input.focus();
    close();
  }

  function render() {
    if (!input.isConnected || document.activeElement !== input || link.horse_id || link.follow_up_of) return;
    const q = input.value.trim().toLowerCase();
    choices = catalog.filter(h => h.name.toLowerCase().includes(q) || h.code.toLowerCase().includes(q));
    const exact = q && choices.some(h => h.name.toLowerCase() === q);
    close();
    if (!choices.length) return;
    const item = (html,i) => `<div role="option" id="${list.id}-${i}" data-option="${i}" aria-selected="false">${html}</div>`;
    list.innerHTML = choices.map((horse,i) => item(`<b>${escape(horse.name)}</b><code>${escape(horse.code)}</code>
      <small>${horse.visit_count} 次就诊 · 最近 ${escape(dateText(horse.last_visit_at))}</small>`,i)).join("") +
      (exact ? item("<b>＋ 另建同名新马</b>",choices.length) : "");
    list.hidden = false;
    list.scrollTop = 0;
    input.setAttribute("aria-expanded","true");
  }

  async function search() {
    if (link.horse_id || link.follow_up_of) return;
    if (catalog) return render();
    if (request) return;
    request = api("./api/horses");
    try {
      catalog = await request;
      render();
    } catch (error) {
      if (form.isConnected && document.activeElement === input) {
        list.textContent = error.message + " 可继续填写新马。";
        list.hidden = false;
      }
    } finally { request = null; }
  }

  input.addEventListener("focus", search);
  input.addEventListener("input", () => { clear(); search(); });
  input.addEventListener("blur", close);
  list.addEventListener("mousedown", event => event.preventDefault());
  list.addEventListener("click", event => {
    const option = event.target.closest("[data-option]");
    if (option) choose(Number(option.dataset.option));
  });
  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape" && !list.hidden) {
      event.preventDefault();
      close();
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      choose(active);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (list.hidden) search();
      if (list.hidden || !list.children.length) return;
      const count = list.children.length, delta = event.key === "ArrowDown" ? 1 : -1;
      if (active >= 0) list.children[active].setAttribute("aria-selected","false");
      active = active < 0 ? (delta > 0 ? 0 : count-1) : (active+delta+count)%count;
      const option = list.children[active];
      option.setAttribute("aria-selected","true");
      input.setAttribute("aria-activedescendant",option.id);
      option.scrollIntoView({block:"nearest"});
    }
  });
  bar.querySelector("button").onclick = () => { clear(); input.focus(); input.select(); };
  if (followUp) {
    bind({follow_up_of:followUp.id}, "复查 · " + (followUp.horse_code || followUp.id));
  } else if (record?.horse_id) {
    bind({horse_id:record.horse_id}, "已关联 · " + record.horse_code);
  }
  return {
    fields:() => link,
    resetSample() {
      if (link.horse_id || link.follow_up_of) input.value = "";
      clear();
    }
  };
}
