export const rights = (id) => {
    if (!id) return 0;
    const b = globalThis.StageSelectViewModel?.findStageButtonById(id);
    if (!b) return 0;
    const s = StageSelectViewModel.getStageState(b.stageName);
    if (s.pending || !s.unlocked) return 0;
    if (s.clearHistory?.cleared) return 2;
    return 1;
};
export function navigatorFor(api, config) {
    const bar = document.createElement('div');
    bar.className = 'obs-window';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '地点观察');
    bar.innerHTML =
        '<button data-obs="home" title="返回入口视角">入口</button><span class="obs-place"></span><button data-obs="prev" aria-label="上一个观察点">‹</button><select aria-label="观察地点，不切换出发关卡"></select><button data-obs="next" aria-label="下一个观察点">›</button><span role="status" class="obs-info"></span>';
    const list = bar.querySelector('select'),
        status = bar.querySelector('.obs-info'),
        caption = bar.querySelector('.obs-place');
    let current = '',
        viewport = null,
        t = 0;

    function refresh() {
        if (!current) return;
        list.value = api.sceneBusy ? api.destination : api.way;
        status.textContent = api.sceneError
            ? '载入失败'
            : api.sceneBusy
              ? '载入中…'
              : api.way
                ? '仅观察'
                : api.unlockHint(current)
                  ? '通关后可查看更多'
                  : '';
        bar.classList.toggle('obs-load', api.sceneBusy);
        bar.querySelector('[data-obs=home]').disabled = !api.way && !api.sceneBusy;
        bar.setAttribute('aria-busy', String(api.sceneBusy));
    }
    const step = (dir) => {
        const count = list.options.length - 1;
        if (count <= 0) return;
        const index =
            list.selectedIndex === 0 ? (dir < 0 ? count - 1 : 0) : (list.selectedIndex - 1 + dir + count) % count;
        api.visit(list.options[1 + index].value);
    };
    bar.querySelector('[data-obs=home]').onclick = () => api.visit('');
    bar.querySelector('[data-obs=next]').onclick = () => step(1);
    bar.querySelector('[data-obs=prev]').onclick = () => step(-1);
    list.onchange = () => api.visit(list.value);
    for (const name of ['pointerdown', 'mousedown', 'dblclick', 'click', 'wheel'])
        bar.addEventListener(name, (e) => e.stopPropagation());
    bar.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation();
    });
    bar.addEventListener('focusin', () => api.prime?.(list.value || list.options[1]?.value));
    bar.addEventListener('pointerenter', () => api.prime?.(list.value || list.options[1]?.value));
    api.notify = refresh;
    api.reveal = () => {
        clearTimeout(t);
        const c = viewport?.querySelector('canvas');
        if (c) {
            c.classList.add('obs-reveal');
            t = setTimeout(() => c.classList.remove('obs-reveal'), 180);
        }
    };
    const detach = () => {
        clearTimeout(t);
        current = '';
        bar.remove();
        viewport?.classList.remove('obs-reserve');
        viewport = null;
    };
    config.artDock = (id, target) => {
        if (!id || !target) {
            detach();
            return 0;
        }
        const rows = api.listFor(id);
        const locked = rows.length === 0;
        if (locked && !api.unlockHint(id)) {
            detach();
            return 0;
        }
        for (const item of bar.querySelectorAll('button,select')) item.hidden = locked;
        if (viewport !== target || !bar.isConnected) {
            detach();
            viewport = target;
            target.appendChild(bar);
            target.classList.add('obs-reserve');
        }
        const btn = StageSelectViewModel.findStageButtonById(id);
        current = id;
        caption.textContent = StageSelectViewModel.getStageDisplayName(btn);
        caption.title = '出发地点保持为 ' + caption.textContent;
        list.replaceChildren(new Option('选择观察位置', ''), ...rows.map((r) => new Option(r.label, r.id)));
        refresh();
        return 49;
    };
    api.dock = config.artDock;
    api.undock = () => {
        detach();
    };
    api.closeDock = () => {
        clearTimeout(t);
        detach();
    };
}
