// The measurements of check-ui-polish.mjs: auditPage runs inside a webview's page (frame.evaluate) and returns what a person would see
// as a defect (faint or invisible text, text or boxes that run out of their box, clipped lists, misaligned form rows, fonts other than
// VS Code's) plus the layout primitives (heading, buttons, lists, search box, paddings) for the consistency part; outliers() compares
// those across the views. Both are plain functions without imports: auditPage is serialized into the page.

/**
 * Runs in the page. `base` is the CSS variable of what VS Code draws behind the webview (--vscode-editor-background for an editor tab,
 * --vscode-sideBar-background for the side bar, --vscode-panel-background for the panel). Returns { violations, layout }.
 */
export function auditPage({ base, scope, contrastOnly }) {
    // scope: the parts that are ours in VS Code's own window (every match); contrastOnly: only the colours there (the layout and the font
    // are VS Code's)
    const scopeRoots = scope ? [...document.querySelectorAll(scope)] : [document.body];
    // VS Code's window has its theme variables on the workbench, a webview on its root
    const rootStyle = getComputedStyle(document.querySelector('.monaco-workbench') ?? document.documentElement);
    const probe = document.createElement('span');
    document.body.appendChild(probe);
    const cache = new Map();
    /** any CSS colour -> [r, g, b, a] (0-255, alpha 0-1), through the browser */
    const rgba = text => {
        if (cache.has(text)) return cache.get(text);
        probe.style.color = '';
        probe.style.color = text;
        const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(probe).color);
        const parts = m ? m[1].split(/[\s,/]+/).filter(Boolean).map(Number) : [0, 0, 0, 1];
        const value = [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
        cache.set(text, value);
        return value;
    };
    const baseColor = rgba(rootStyle.getPropertyValue(base).trim() || rootStyle.getPropertyValue('--vscode-editor-background').trim() || '#000');
    const blend = (top, alpha, under) => [0, 1, 2].map(i => top[i] * alpha + under[i] * (1 - alpha));
    const luminance = rgb => {
        const [r, g, b] = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const hex = rgb => `#${rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    const chain = el => { const list = []; for (let e = el; e && e.nodeType === 1; e = e.parentElement) list.unshift(e); return list; };
    /** the colour behind an element: the base, then every ancestor's background (with its opacity) from the root down */
    const backgroundOf = el => {
        let color = baseColor.slice(0, 3);
        let opacity = 1;
        for (const e of chain(el)) {
            const style = getComputedStyle(e);
            opacity *= Number(style.opacity);
            const bg = rgba(style.backgroundColor);
            if (bg[3] > 0) color = blend(bg, bg[3] * opacity, color);
        }
        return { color, opacity };
    };
    const path = el => {
        const parts = [];
        for (let e = el; e && e.nodeType === 1 && e !== document.body && parts.length < 5; e = e.parentElement) {
            const cls = [...e.classList].filter(c => !/^(codicon-|css-)/.test(c) || e.classList.contains('codicon')).slice(0, 2).map(c => `.${c}`).join('');
            const role = e.getAttribute('role') ? `[role=${e.getAttribute('role')}]` : '';
            parts.unshift(`${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${cls}${role}`);
        }
        return parts.join(' > ');
    };
    const ownText = el => [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').replace(/\s+/g, ' ').trim();
    const visible = el => {
        if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    };
    // a disabled control and the text of its label (WCAG exempts inactive controls)
    const disabled = el => !!el.closest(':disabled, [aria-disabled=true], [disabled]') || !!el.closest('label')?.querySelector('input:disabled, select:disabled');
    const isIcon = el => el.classList.contains('codicon') || /codicon/i.test(getComputedStyle(el).fontFamily) || el.classList.contains('theme-glyph');
    // BlinkMacSystemFont is Chromium's old name of system-ui: the computed style of an element says "system-ui" where the variable of
    // VS Code's font on macOS says BlinkMacSystemFont (run 51485170793: 40 "font" findings per theme, the same font)
    const norm = family => family.replace(/["']/g, '').split(',').map(f => f.trim().toLowerCase()).filter(Boolean).map(f => f === 'blinkmacsystemfont' ? 'system-ui' : f).join(',');
    const uiFont = norm(rootStyle.getPropertyValue('--vscode-font-family'));
    const editorFont = norm(rootStyle.getPropertyValue('--vscode-editor-font-family'));
    const snippet = el => (ownText(el) || el.value || el.getAttribute('aria-label') || el.className || '').toString().slice(0, 40);

    const semanticIcons = ['--vscode-problemsErrorIcon-foreground', '--vscode-problemsWarningIcon-foreground', '--vscode-problemsInfoIcon-foreground',
        '--vscode-editorError-foreground', '--vscode-editorWarning-foreground', '--vscode-editorInfo-foreground']
        .map(name => rootStyle.getPropertyValue(name).trim()).filter(Boolean).map(rgba);
    const violations = [];
    let audited = 0;
    const add = (kind, el, detail) => violations.push({ kind, path: path(el), text: snippet(el), detail });
    const all = scopeRoots.flatMap(root => [...root.querySelectorAll('*')]).filter(el => el !== probe && !['SCRIPT', 'STYLE', 'TEMPLATE', 'OPTION', 'BR'].includes(el.tagName) && visible(el));

    // Contrast, invisible text, fonts
    for (const el of all) {
        const style = getComputedStyle(el);
        const icon = isIcon(el);
        const value = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && !['checkbox', 'radio', 'range', 'color', 'hidden'].includes(el.type)
            ? (el.tagName === 'SELECT' ? el.selectedOptions[0]?.textContent ?? '' : el.value) : '';
        const text = ownText(el) || value;
        if (!text && !icon) continue;
        if (disabled(el)) continue;
        audited++;
        const { color: bg, opacity } = backgroundOf(el);
        const fg = rgba(style.color);
        const seen = blend(fg, fg[3] * opacity, bg);
        const ratio = contrast(seen, bg);
        const size = parseFloat(style.fontSize);
        const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
        // an icon in the theme's own colour for errors, warnings and infos (VS Code's Problems view has them so) needs only to keep the
        // contrast the theme gives it on the view's background: a background of ours must not make it worse
        const themeIcon = icon && semanticIcons.some(c => c[3] > 0 && [0, 1, 2].every(i => Math.abs(c[i] - fg[i]) < 2));
        const needed = themeIcon ? Math.min(3, contrast(fg.slice(0, 3), baseColor.slice(0, 3)) - 0.05) : icon ? 3 : large ? 3 : 4.5;
        const info = `${ratio.toFixed(2)}:1 (needs ${needed}) text ${hex(seen)} on ${hex(bg)}${opacity < 1 ? `, opacity ${opacity.toFixed(2)}` : ''}`;
        if (ratio < 1.1) add('invisible', el, info);
        else if (ratio < needed) add(icon ? 'icon contrast' : 'contrast', el, info);
        if (!icon && text && !contrastOnly) {
            const family = norm(style.fontFamily);
            const code = !!el.closest('code, pre, kbd, samp, .monaco-editor, [class*=code], [class*=mono]');
            if (family !== uiFont && !(code && family === editorFont)) add('font', el, `${style.fontFamily} (VS Code's: ${rootStyle.getPropertyValue('--vscode-font-family').trim()})`);
        }
    }

    if (!contrastOnly) {
    // Horizontal overflow (the deepest boxes only) and clipped content
    const overflowing = [];
    for (const el of all) {
        const style = getComputedStyle(el);
        // text only for screen readers (a 1 px box clipped away on purpose: the tree's ", 2 warnings", #94) is not shown
        if (el.closest('.visually-hidden')) continue;
        // a push button whose label wrapped and runs out of its height (a fixed height and a narrow window)
        if (el.matches('button, [role=button]') && el.scrollHeight > el.clientHeight + 2 && ownText(el)) {
            add('clipped', el, `label ${el.scrollHeight}px tall in a button of ${el.clientHeight}px (it wrapped)`);
        }
        // a text area that hides its lines (no scroll bar) shows only part of its text
        if (el.tagName === 'TEXTAREA' && /hidden|clip/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 2) {
            add('clipped', el, `text ${el.scrollHeight}px tall in a text box of ${el.clientHeight}px without a scroll bar`);
        }
        if (style.display === 'inline' || ['INPUT', 'TEXTAREA', 'SELECT', 'svg', 'IMG'].includes(el.tagName)) continue;
        const scrolls = /auto|scroll/;
        if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && !scrolls.test(style.overflowX) && style.textOverflow !== 'ellipsis') {
            overflowing.push({ el, detail: `content ${el.scrollWidth}px wide in a box of ${el.clientWidth}px (overflow-x ${style.overflowX})` });
        }
        if (/hidden|clip/.test(style.overflowY) && el.clientHeight >= 4 && el.scrollHeight > el.clientHeight + 2 && style.textOverflow !== 'ellipsis' && style.webkitLineClamp === 'none') {
            add('clipped', el, `content ${el.scrollHeight}px tall in a box of ${el.clientHeight}px without a scroll bar (overflow-y ${style.overflowY})`);
        }
        const listish = el.matches('ul, ol, table, [role=list], [role=listbox], [role=tree], [role=grid], [role=table]');
        if (listish && style.overflowY === 'visible' && el.clientHeight >= 4 && el.scrollHeight > el.clientHeight + 2 && style.height !== 'auto') {
            add('list spills', el, `content ${el.scrollHeight}px tall runs out of its ${el.clientHeight}px box (overflow visible)`);
        }
    }
    for (const { el, detail } of overflowing) {
        if (overflowing.some(o => o.el !== el && el.contains(o.el))) continue;
        // which content: the box's text and where it is (a box of plain divs has no other name)
        const r = el.getBoundingClientRect();
        add('overflow', el, `${detail}, at ${Math.round(r.left)},${Math.round(r.top)}: "${el.textContent.replace(/\s+/g, ' ').trim().slice(0, 60)}"`);
    }

    // Checkboxes: left of their label's text, one column per list
    const textBox = node => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, { acceptNode: n => n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
        const first = walker.nextNode();
        if (!first) return undefined;
        const range = document.createRange();
        range.selectNodeContents(first);
        const r = range.getBoundingClientRect();
        return r.width > 0 ? r : undefined;
    };
    const boxes = all.filter(el => el.matches('input[type=checkbox], input[type=radio], [role=checkbox]'));
    const columns = new Map();
    for (const box of boxes) {
        const label = box.closest('label') ?? (box.id ? document.querySelector(`label[for="${CSS.escape(box.id)}"]`) : null) ?? box.nextElementSibling;
        const r = box.getBoundingClientRect();
        // a label in a column of its own (a form row: label left, control right) is not the box's text
        const own = label && (label.contains(box) || label === box.nextElementSibling);
        const t = own ? textBox(label) : undefined;
        if (t) {
            if (t.left - r.right > 16) add('checkbox far from its label', box, `${Math.round(t.left - r.right)}px between the box and its text`);
            if (r.right > t.left + 1) add('checkbox right of its label', box, `box ${Math.round(r.left)}-${Math.round(r.right)}px, label text from ${Math.round(t.left)}px`);
            const middle = (r.top + r.bottom) / 2;
            if (middle < t.top - 2 || middle > t.bottom + 2) add('checkbox beside its label', box, `box middle at ${Math.round(middle)}px, label text ${Math.round(t.top)}-${Math.round(t.bottom)}px`);
        }
        const row = label && label.contains(box) ? label : box.parentElement;
        const list = row?.parentElement;
        if (!list) continue;
        // a tree's indentation is meant: rows of one list at the same depth of li nesting share a column
        let depth = 0;
        for (let e = row; e && e !== list; e = e.parentElement) if (e.tagName === 'LI') depth++;
        const key = list;
        if (!columns.has(key)) columns.set(key, []);
        columns.get(key).push({ box, left: r.left, top: r.top, depth, style: getComputedStyle(row).paddingLeft });
    }
    // a near miss is the mistake (a box a few pixels off its neighbours); boxes side by side in a row (a radio group) or in columns of a
    // grid are meant
    const nearMiss = values => { const v = [...new Set(values)].sort((a, b) => a - b); return v.some((x, i) => i > 0 && x - v[i - 1] > 2 && x - v[i - 1] < 24); };
    for (const [, members] of columns) {
        if (members.length < 2) continue;
        for (const depth of new Set(members.map(m => m.depth))) {
            const same = members.filter(m => m.depth === depth);
            const lefts = same.map(m => Math.round(m.left));
            if (nearMiss(lefts)) add('checkboxes not in one column', same[0].box, `lefts ${JSON.stringify([...new Set(lefts)])}`);
        }
    }

    // Form labels: left-aligned, one column per form
    const formLabels = all.filter(el => el.matches('label, dt') && !el.querySelector('input[type=checkbox], input[type=radio]') && ownText(el) && el.parentElement?.firstElementChild === el && el.parentElement.children.length > 1);
    const labelColumns = new Map();
    for (const label of formLabels) {
        const align = getComputedStyle(label).textAlign;
        if (!/left|start|-webkit-auto/.test(align)) add('label not left-aligned', label, `text-align ${align}`);
        const form = label.parentElement.parentElement;
        if (!labelColumns.has(form)) labelColumns.set(form, []);
        labelColumns.get(form).push({ label, left: Math.round(label.getBoundingClientRect().left) });
    }
    for (const [, members] of labelColumns) {
        if (members.length < 2) continue;
        const lefts = members.map(m => m.left);
        if (nearMiss(lefts)) add('labels not in one column', members[0].label, `lefts ${JSON.stringify([...new Set(lefts)])}`);
    }

    }

    // Layout primitives for the consistency part
    const px = v => Math.round(parseFloat(v) || 0);
    const var_ = name => rgba(rootStyle.getPropertyValue(name).trim() || 'transparent');
    const h1 = all.find(el => el.tagName === 'H1');
    const h1Style = h1 && getComputedStyle(h1);
    const sameColor = (a, b) => a && b && a[3] > 0 && [0, 1, 2].every(i => Math.abs(a[i] - b[i]) < 2);
    const primaryBg = var_('--vscode-button-background');
    const secondaryBg = var_('--vscode-button-secondaryBackground');
    // push buttons (a dialog's or a form's): not tabs, list or tree rows, menu items, links, drop-down triggers or toolbar toggles
    const pushButton = el => {
        if (el.matches('[role=tab], [role=option], [role=treeitem], [role=menuitem], [aria-haspopup], [aria-pressed], .link, a') || el.closest('[role=tablist], [role=tree], [role=listbox], thead')) return false;
        if (!(ownText(el) || el.textContent.trim()) || isIcon(el)) return false;
        const bg = rgba(getComputedStyle(el).backgroundColor);
        return el.matches('.action, .vscrui-button, [class*=button]') || sameColor(bg, primaryBg) || sameColor(bg, secondaryBg);
    };
    const buttons = all.filter(el => el.matches('button, [role=button], input[type=button], input[type=submit]') && pushButton(el));
    const buttonInfo = buttons.map(b => {
        const s = getComputedStyle(b);
        const r = b.getBoundingClientRect();
        const bg = rgba(s.backgroundColor);
        return {
            label: b.textContent.trim().slice(0, 30), cls: b.className, height: Math.round(r.height), fontSize: px(s.fontSize), radius: s.borderRadius, padding: `${px(s.paddingTop)} ${px(s.paddingLeft)}`,
            kind: sameColor(bg, primaryBg) ? 'primary' : sameColor(bg, secondaryBg) ? 'secondary' : bg[3] === 0 ? 'transparent' : `other ${hex(bg)}`,
            left: Math.round(r.left), bottomGap: Math.round(innerHeight - r.bottom),
            fixed: (() => { for (let e = b; e; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'fixed' || p === 'sticky') return p; } return ''; })(),
        };
    });
    // the dialog buttons: the row that holds the primary one
    const primary = buttons.find(b => sameColor(rgba(getComputedStyle(b).backgroundColor), primaryBg));
    const bar = primary?.parentElement;
    const barButtons = bar ? buttonInfo.filter((_, i) => bar.contains(buttons[i]) && buttons[i].parentElement === bar) : [];
    const barRect = bar?.getBoundingClientRect();
    const rowsOf = sel => all.filter(el => el.matches(sel));
    const listRows = rowsOf('[role=option], [role=treeitem], .tree-node, tbody tr, [role=row]:not(:has(th))');
    const selected = listRows.find(r => r.matches('[aria-selected=true], .selected, .is-selected'));
    const search = all.find(el => el.matches('input[type=search], input[type=text][placeholder*=earch i], input[aria-label*=earch i]'));
    const searchStyle = search && getComputedStyle(search);
    const bodyStyle = getComputedStyle(document.body);
    const firstContent = h1 ?? all.find(el => ownText(el));
    const listBoxes = rowsOf('[role=listbox], [role=tree], [role=list], ul, table, [role=grid]').map(l => getComputedStyle(l)).map(s => `${px(s.borderTopWidth)}px ${s.borderTopStyle}`);
    const layout = {
        heading: h1Style ? `${px(h1Style.fontSize)}px/${h1Style.fontWeight}` : 'none',
        contentLeft: firstContent ? Math.round(firstContent.getBoundingClientRect().left) : -1,
        contentTop: firstContent ? Math.round(firstContent.getBoundingClientRect().top) : -1,
        bodyPadding: `${px(bodyStyle.paddingTop)} ${px(bodyStyle.paddingRight)} ${px(bodyStyle.paddingBottom)} ${px(bodyStyle.paddingLeft)}`,
        buttonHeights: [...new Set(buttonInfo.map(b => b.height))].sort(),
        buttonKinds: [...new Set(buttonInfo.map(b => b.kind))].sort(),
        buttonRadius: [...new Set(buttonInfo.map(b => b.radius))],
        buttonFontSizes: [...new Set(buttonInfo.map(b => b.fontSize))],
        buttonBar: !bar ? 'none' : {
            buttons: barButtons.map(b => `${b.label}:${b.kind}`),
            primaryRightmost: barButtons.length > 0 && barButtons[barButtons.length - 1].kind === 'primary',
            justify: getComputedStyle(bar).justifyContent,
            fixed: barButtons[0]?.fixed || '',
            atBottom: barRect ? Math.round(innerHeight - barRect.bottom) : -1,
            alignRight: barRect ? Math.round(innerWidth - barRect.right) : -1,
        },
        listRows: listRows.length,
        rowHeight: listRows.length ? (() => { const h = listRows.map(r => Math.round(r.getBoundingClientRect().height)).sort((a, b) => a - b); return h[Math.floor(h.length / 2)]; })() : 0,
        rowIcons: listRows.length ? Math.round(100 * listRows.filter(r => r.querySelector('.codicon, img, .theme-glyph, svg')).length / listRows.length) : -1,
        selection: selected ? (() => { const bg = rgba(getComputedStyle(selected).backgroundColor); return sameColor(bg, var_('--vscode-list-activeSelectionBackground')) ? 'activeSelection' : sameColor(bg, var_('--vscode-list-inactiveSelectionBackground')) ? 'inactiveSelection' : bg[3] === 0 ? 'none' : `other ${hex(bg)}`; })() : 'n/a',
        listBorders: [...new Set(listBoxes)],
        search: search ? `${Math.round(search.getBoundingClientRect().height)}px ${px(searchStyle.borderTopWidth)}px-border${search.parentElement?.querySelector('.codicon') ? ' icon' : ''}` : 'none',
    };
    probe.remove();
    return { violations, layout, buttons: buttonInfo, audited, themeId: `${document.body.dataset.vscodeThemeId ?? ''}|${document.body.dataset.vscodeThemeName ?? ''}|${document.body.className}` };
}

/** The views whose value of a layout key differs from the majority's: [{ key, majority, outliers: [{ view, value }] }] */
export function outliers(layouts, keys) {
    const result = [];
    for (const key of keys) {
        const values = Object.entries(layouts).map(([view, layout]) => [view, JSON.stringify(typeof key === 'function' ? key(layout) : layout[key])]).filter(([, v]) => v !== undefined && !['"n/a"', '[]', '"none"'].includes(v));
        const counts = new Map();
        for (const [, v] of values) counts.set(v, (counts.get(v) ?? 0) + 1);
        const [majority, count] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
        if (!majority || count === values.length) continue;
        result.push({ key: typeof key === 'function' ? key.label : key, majority, count, outliers: values.filter(([, v]) => v !== majority).map(([view, value]) => ({ view, value })) });
    }
    return result;
}
