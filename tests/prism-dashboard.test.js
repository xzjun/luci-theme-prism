'use strict';

// Prism dashboard page (admin/status/prism-dashboard): menu registration, the
// stock overview staying panel-free, and honesty constraints on the new
// dashboard script/styles — no CDN or external resource loads, no fabricated
// NAT-type / app-identification copy, no hover animation on the big cards.
// The one allowed external URL is the NAT test button's link, which the user
// opens in a new window; it is an anchor href, not a loaded resource.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const NAT_TEST_URL = 'https://ai.koolcenter.com/nat/';

function read(rel) {
	assert.ok(fs.existsSync(rel), rel + ' must exist');
	return fs.readFileSync(rel, 'utf8');
}

test('menu registers admin/status/prism-dashboard without overriding status/overview', () => {
	const menu = JSON.parse(read('root/usr/share/luci/menu.d/luci-theme-prism.json'));
	const entry = menu['admin/status/prism-dashboard'];
	assert.ok(entry, 'menu json must contain admin/status/prism-dashboard');
	assert.ok(!('admin/prism' in menu) && !('admin/prism/dashboard' in menu),
		'no standalone Prism category');
	assert.ok(Number.isInteger(entry.order) && entry.order < 1,
		'dashboard is first in Status, above Overview (order 1); ' +
		'LuCI dispatcher only accepts integer orders — a fractional ' +
		'order is dropped and the entry sinks to the bottom');
	const menuJs = read('htdocs/luci-static/resources/menu-prism.js');
	assert.match(menuJs, /prism-dashboard[\s\S]{0,200}unshift/,
		'sidebar pins the dashboard first in Status regardless of menu cache');
	assert.equal(entry.title, 'Prism',
		'sidebar + breadcrumb read just "Prism" (capsule keeps Prism Dashboard)');
	assert.equal(entry.action && entry.action.type, 'view');
	assert.match(String(entry.action.path || ''), /dashboard/);
	/* the native overview keeps its own registration; Prism must not
	   shadow it. The merged page has ONE sidebar entry (Status →
	   Prism Dashboard): no System → Prism Theme entry, settings are
	   reached via the segmented capsule; the update ACL rides on the
	   dashboard entry so settings RPCs stay granted. */
	assert.ok(!('admin/status/overview' in menu), 'menu json must not override admin/status/overview');
	assert.ok(!('admin/system/prism-update' in menu),
		'no System → Prism Theme sidebar entry');
	assert.ok(entry.depends.acl.includes('luci-theme-prism-update'),
		'dashboard entry carries the theme-settings ACL');
});

test('merged page: dashboard + theme settings switched by segmented capsule only', () => {
	const view = read('htdocs/luci-static/resources/view/prism/dashboard.js');
	assert.doesNotMatch(view, /cb-merged-tabs|cb-merged-tab/, 'merged page has no tab bar — capsule entry only');
	assert.match(view, /onOpenSettings: \(\) => showPane\(activePane === 'settings' \? 'dashboard' : 'settings'\)/,
		'capsule flips panes in place, no navigation');
	assert.match(view, /L\.require\('prism\.settings'\)/,
		'settings pane lazily loads the shared prism.settings module');
	assert.doesNotMatch(view, /view\.system\.prism-update|new SettingsView/,
		'never loads a view.* module into the merged page (LuCI would overwrite #view)');
	assert.match(view, /isActive: \(\) => shell\.isConnected && activePane === 'settings'/,
		'settings update poll pauses while the dashboard pane shows');
	const settingsMod = read('htdocs/luci-static/resources/prism/settings.js');
	assert.match(settingsMod, /'require baseclass';/,
		'settings is a plain baseclass resource module, not a view');
	assert.doesNotMatch(settingsMod, /'require view';|view\.extend/,
		'settings module cannot be auto-instantiated over #view');
	assert.match(settingsMod, /if \(!force && typeof isActive === 'function' && !isActive\(\)\) return;/,
		'update-status poll skips while inactive');
	const standalone = read('htdocs/luci-static/resources/view/system/prism-update.js');
	assert.match(standalone, /'require prism\.settings as settings';[\s\S]*return settings\.render\(data\);/,
		'standalone settings route forwards to the shared module');
	assert.match(view, /'class': 'cb-merged-seg', 'role': 'tablist'/,
		'shell-owned two-segment capsule beside refresh, no gear button');
	assert.match(view, /\[ 'dashboard', 'settings' \]\.map\(\(key\) => \{[\s\S]{0,400}'click': \(\) => showPane\(key\)/,
		'both capsule segments switch panes directly, both ways');
	assert.match(view, /'aria-label': tr\('Prism Dashboard'\) \+ ' \/ ' \+ tr\('Prism Theme Settings'\)/,
		'capsule aria-label keeps the full names');
	assert.doesNotMatch(view, /cb-merged-seg-full|cb-merged-seg-short/,
		'no full/short label pair left: one short label everywhere');
	assert.doesNotMatch(view, /gearBtn|gearIco/,
		'no gear entry left in the merged view');
	assert.match(view, /segBtns\[key\]\.classList\.toggle\('cb-merged-seg-btn-active', on\)/,
		'selected segment follows the active pane');
	/* r16: prism.js (always current) owns a capture-phase fallback
	 * switcher, so a stale cached view JS cannot strand the capsule */
	const prismJs = read('htdocs/luci-static/prism/prism.js');
	assert.match(prismJs, /Merged-page capsule fallback switcher/,
		'prism.js carries the capsule fallback switcher');
	assert.match(prismJs, /closest\('\.cb-merged-seg-btn\[data-pane\]'\)[\s\S]{0,2000}getElementById\('prism-merged-settings'\)/,
		'fallback toggles both panes by id');
	assert.match(prismJs, /pane\.style\.setProperty\('display', 'none', 'important'\)/,
		'fallback hides the outgoing pane with !important');
	/* r17: pointerdown coordinate hit-test + watchdog, so the
	 * switch survives overlays/inert/click suppression/desync */
	assert.match(prismJs, /addEventListener\('pointerdown', onPress, true\)/,
		'capsule switches on pointerdown, not only click');
	assert.match(prismJs, /function segBtnAt\(x, y\)/,
		'segment hit-tested by coordinates');
	assert.match(prismJs, /watchdog: panes must always match[\s\S]{0,900}\}, 400\);/,
		'watchdog reconciles panes with the active segment/hash');
	/* r18: root cause was loading view.* settings over #view; with
	 * prism.settings the switch is in place again, no reload */
	assert.match(prismJs, /auto-instantiates view\.\* modules over #view/,
		'fallback documents the view.* root cause');
	assert.doesNotMatch(prismJs, /function switchTo[\s\S]{0,500}location\.reload/,
		'capsule switch never reloads the page');
	assert.match(prismJs, /function switchTo\(key\) \{[\s\S]{0,300}applyPane\(key, true\)/,
		'pressing a segment applies the pane in place, entrance included');
	/* the fallback swaps panes on pointerdown, so it must also start
	 * the entrance then: starting it on click painted the incoming
	 * pane at rest first, then dropped it 38px to keyframe one */
	assert.match(prismJs, /else if \(animateEnter && switching\) \{[\s\S]{0,900}pane\.classList\.add\('cb-merged-pane-enter'\);\s*pane\.dataset\.cbEntered = '1';/,
		'fallback starts the pane entrance on pointerdown, not click');
	assert.match(prismJs, /if \(h === 'dashboard' \|\| h === 'settings'\) applyPane\(h, true\);/,
		'hash switches animate from the fallback swap too');
	assert.match(view, /if \(pane\.dataset\.cbEntered !== '1'\) \{\s*pane\.classList\.remove\('cb-merged-pane-enter'\);/,
		'view never restarts an entrance the fallback already started');
	assert.match(view, /delete pane\.dataset\.cbEntered;/,
		'entered flag clears when the pane hides, so the next switch animates');
	const shellCss = read('styles/03-shell.css');
	assert.match(shellCss, /\.cb-merged-seg \{[\s\S]{0,200}border-radius: 999px;[\s\S]{0,80}background: var\(--cb-fill-2\);/,
		'capsule track is a grey pill like the weather forecast tabs');
	assert.match(view, /cb-merged-seg-thumb/,
		'capsule has a sliding white thumb');
	assert.match(view, /btnRect\.left - segRect\.left - seg\.clientLeft/,
		'thumb slides to the selected segment');
	assert.match(shellCss, /\.cb-merged-seg-thumb \{[\s\S]{0,300}background: var\(--cb-seg-glass\);[\s\S]{0,300}transition: transform var\(--cb-merged-anim\), width var\(--cb-merged-anim\)/,
		'soft-glass thumb pill slides on the shared merged-switch clock');
	assert.match(shellCss, /\.cb-toolbar > \.cb-github \{ order: 6; \}/,
		'GitHub icon sits at the far right of the toolbar');
	assert.match(shellCss, /\.cb-toolbar > \.cb-merged-seg \{ order: 1; \}[\s\S]{0,80}\.cb-toolbar > \.cb-appearance \{ order: 2; \}[\s\S]{0,80}\.cb-toolbar > \.cb-lang \{ order: 3; \}/,
		'top-right capsules run Prism, appearance, then language');
	assert.match(prismJs, /toolbar\.appendChild\(wrap\);[\s\S]{0,200}renderLanguage\(wrap, L10N, info\)/,
		'shell mounts the language switch in the toolbar, not the sidebar footer');
	assert.match(read('htdocs/luci-static/prism/prism.js'),
		/github: '<path fill="currentColor" stroke="none" d="M12 \.297c-6\.63/,
		'GitHub icon is the complete filled mark, not a partial outline');
	assert.match(shellCss, /\.cb-toolbar > #indicators \{ order: 4; \}/,
		'refresh indicator sits left of the gear and GitHub icon');
	assert.doesNotMatch(shellCss, /cb-toolbar-actions|cb-toolbar-reboot/,
		'no reboot capsule in the top-right any more');
	assert.doesNotMatch(prismJs, /cb-toolbar-actions|cb-toolbar-reboot|cb-toolbar-logout/,
		'shell never mounts top-right reboot/log-out entries');
	const menuJs = read('htdocs/luci-static/resources/menu-prism.js');
	assert.match(prismJs, /class: 'cb-foot-actions'/,
		'reboot and log out share one sidebar-bottom row');
	assert.match(prismJs, /class: 'cb-foot-action cb-foot-reboot', href: opts\.rebootUrl[\s\S]{0,300}class: 'cb-foot-action cb-foot-logout', href: opts\.logoutUrl/,
		'reboot sits left of log out in the bottom row');
	assert.match(shellCss, /\.cb-foot-actions \{[\s\S]{0,300}grid-template-columns: 1fr 1fr; gap: 2px;[\s\S]{0,300}padding: 4px;[\s\S]{0,200}border-radius: 999px;[\s\S]{0,120}background: var\(--cb-fill-2\);/,
		'reboot and log out share one bottom capsule track, not two pills');
	assert.match(shellCss, /\.cb-foot-action \{[\s\S]{0,400}background: transparent; color: var\(--cb-text\);/,
		'bottom capsule segments are transparent with pure black/white text');
	assert.match(shellCss, /html\.cb-collapsed \.cb-foot-actions \{ grid-template-columns: 1fr; width: 56px; \}/,
		'collapsed rail keeps one vertical bottom capsule');
	assert.match(shellCss, /\.cb-sidebar-foot \{[\s\S]{0,200}flex-direction: column;/,
		'sidebar footer holds only the reboot/log-out action row');
	assert.match(menuJs, /rebootUrl: L\.url\(root\.name, 'system', 'reboot'\),/,
		'reboot route is global: stock route on every page, not menu-gated');
	assert.match(menuJs, /logoutUrl: L\.url\(root\.name, 'logout'\),/,
		'log-out route is global: stock route on every page, not menu-gated');
	assert.match(shellCss, /\.cb-lang-flag \{[\s\S]{0,250}gap: 2px;[\s\S]{0,80}padding: 4px;[\s\S]{0,120}border-radius: 999px;[\s\S]{0,60}background: var\(--cb-fill-2\);/,
		'flag language capsule track matches the toolbar capsules');
	assert.match(shellCss, /\.cb-lang-flag-thumb \{[\s\S]{0,300}border: 1px solid var\(--cb-seg-glass-edge\);[\s\S]{0,120}background: var\(--cb-seg-glass\);[\s\S]{0,200}transition: transform \.38s cubic-bezier\(\.22, 1, \.36, 1\);/,
		'flag capsule thumb is the same bordered soft-glass pill, same slide ease');
	assert.match(shellCss, /\.cb-lang-flag-btn \{[\s\S]{0,400}padding: 5px 14px;[\s\S]{0,250}font-size: 12\.5px; font-weight: 550;/,
		'flag capsule segments match toolbar capsule type');
	assert.match(shellCss, /\.cb-lang-flag-btn\.active \{ color: var\(--cb-text\); font-weight: 700; \}/,
		'selected language segment is bold like the selected toolbar segment');
	assert.match(shellCss, /\.cb-lang\.busy \{ pointer-events: none; \}/,
		'busy language capsule blocks clicks without dimming the sliding thumb');
	assert.doesNotMatch(shellCss, /\.cb-lang\.busy \{ opacity:/,
		'language switch never ghosts the capsule mid-slide');
	assert.match(read('htdocs/luci-static/prism/prism.js'),
		/btn\.addEventListener\('click', \(\) => \{ select\(i\); go\(o\.code, 400\); \}\);/,
		'flag capsule lets the thumb finish sliding before the words swap');
	/* phone widths hide the capsule; the mini button is the only
	   language control there. Capturing "the other language" once
	   at render made zh→en work and then stranded the page in
	   English (every later tap re-requested English, a no-op) —
	   the iOS switch-back bug. The target must be resolved from
	   the live current value at click time, and the capsule thumb
	   must follow so a resize/rotate shows the right segment. */
	assert.match(prismJs,
		/mini\.addEventListener\('click', \(\) => \{\s*\n\s*const target = ordered\.find\(\(o\) => o\.code !== currentValue\);\s*\n\s*if \(!target\) return;\s*\n\s*select\(ordered\.indexOf\(target\)\);\s*\n\s*go\(target\.code\);\s*\n\s*\}\);/,
		'mini language button resolves its target at click time, never a render-time capture');
	assert.doesNotMatch(prismJs, /go\(other\.code\)/,
		'mini language button never re-requests the render-time other language');
	/* seamless switch: no page reload — catalogues load in parallel
	   with the thumb slide, then every word swaps in place and the
	   dictionaries mutate in place so later polls render in the new
	   language. Reload survives only as the catalogue-failure
	   fallback, still marked so the entrance is skipped. */
	assert.match(prismJs,
		/Promise\.all\(\[ persist, slide, loadLanguageCatalogues\(effective\) \]\)[\s\S]{0,200}applyLanguageInPlace\(effective, results\[2\]\);/,
		'language switch swaps in place after the slide, never reloads');
	assert.match(prismJs,
		/loadLanguageCatalogues[\s\S]{0,1600}admin', 'translations', luciCode/,
		'LuCI catalogue is fetched from admin/translations for the target language');
	/* LuCI streams window.TR={"hash":"…",}; with a trailing comma
	   JSON.parse rejects — that broke switching back to Chinese
	   (English fetches no catalogue) while zh→en worked. The UCI
	   code zh_Hans must also be hyphenated to zh-Hans, the form
	   the dispatcher loads catalogues by. */
	assert.match(prismJs,
		/JSON\.parse\(catalogueToJson\(String\(text\)\.slice\(start, end \+ 1\)\)\)/,
		'catalogue parser rewrites the JS literal (trailing comma) before JSON.parse');
	/* The release minifier strips quotes off identifier keys in
	   the bundled catalogues (Weather:"天气与环境") — that is
	   the form the router serves. Parsing it as JSON failed on
	   device while unminified sources parsed locally, and the
	   swallowed failure left only the sidebar/breadcrumb (LuCI
	   catalogue) Chinese with the rest of the page English.
	   Extract the real parser and feed it the minified shape. */
	const parserSrc = prismJs.match(
		/const catalogueToJson = \(src\) => \{[\s\S]*?\n\t\};\n\tconst parseCatalogue = \(text\) => \{[\s\S]*?\n\t\};/);
	assert.ok(parserSrc, 'catalogue parser is extractable for a functional test');
	const parseCatalogue = new Function(parserSrc[0] + '\nreturn parseCatalogue;')();
	assert.deepEqual(
		parseCatalogue('(window.Carbon=window.Carbon||{}).I18N={Weather:"天气与环境","Prism Dashboard":"Prism 仪表盘",Now:"现在",};'),
		{ Weather: '天气与环境', 'Prism Dashboard': 'Prism 仪表盘', Now: '现在' },
		'minified catalogue (bare keys, trailing comma) parses');
	assert.deepEqual(
		parseCatalogue('window.TR={"25285c6f":"状态","6eb360d8":"刷新",};'),
		{ '25285c6f': '状态', '6eb360d8': '刷新' },
		'LuCI catalogue with trailing comma parses');
	assert.throws(
		() => parseCatalogue('(window.Carbon=window.Carbon||{}).I18N={Weather:}'),
		(err) => err && err.catalogueParse === true,
		'a broken catalogue is a tagged parse failure, never silently empty');
	assert.match(prismJs,
		/if \(err && err\.catalogueParse\) throw err;\s*\n\s*return loadPrism\(i \+ 1\);/,
		'a Prism catalogue that exists but does not parse fails the switch (reload fallback), not half-applies');
	/* client filter labels carry counts, so they translate by
	   phrase, not exact match — and the poll re-renders them from
	   the catalogue keys ("Wired clients", "Online devices").
	   Round-tripping must keep the whole phrases intact: a map
	   built from short forms spliced them into "有线终端 clients"
	   / "在线 生态终端" after a few switches. Extract the real
	   map builder and run the labels through it repeatedly. */
	const mapSrc = prismJs.match(
		/const escapeRegExp = [\s\S]*?\n\tfunction translateLangString\(map, text\) \{[\s\S]*?\n\t\}\n\tfunction translateLangSubtree/);
	assert.ok(mapSrc, 'language map builder is extractable for a functional test');
	const langMap = new Function(mapSrc[0].replace(/\n\tfunction translateLangSubtree$/, '') +
		'\nreturn { buildLanguageMap, translateLangString };')();
	const zhDict = parseCatalogue(read('htdocs/luci-static/prism/i18n/zh-cn.js'));
	const toEn = langMap.buildLanguageMap(zhDict, {}, {}, {});
	const toZh = langMap.buildLanguageMap({}, {}, zhDict, {});
	let clientLabels = ['全部客户端 (13)', '有线终端 (5)', '无线终端 (8)', '在线 (13)', '离线 (4)'];
	for (let i = 0; i < 3; i++) {
		clientLabels = clientLabels.map((label) => langMap.translateLangString(toEn, label));
		assert.deepEqual(clientLabels,
			['All clients (13)', 'Wired clients (5)', 'Wireless clients (8)',
				'Online devices (13)', 'Offline devices (4)'],
			'client filter labels translate whole to English, cycle ' + i);
		clientLabels = clientLabels.map((label) => langMap.translateLangString(toZh, label));
		assert.deepEqual(clientLabels,
			['全部客户端 (13)', '有线终端 (5)', '无线终端 (8)', '在线 (13)', '离线 (4)'],
			'client filter labels translate whole back to Chinese, cycle ' + i);
	}
	/* targets that contain their source ("PPPoE" -> "PPPoE 拨号",
	   "WAN IP" -> "WAN IPv4", "Singapore" -> "Singapore · 新加坡")
	   stacked a suffix on every switch when the phrase pass ran
	   over exact results and rescanned its own output
	   ("PPPoE 拨号 拨号", "WAN IPv4v4v4…"). Translation must be
	   idempotent: the MutationObserver also feeds it fresh poll
	   renders that are already in the target language. */
	for (const [ en, zh ] of [
		[ 'PPPoE', 'PPPoE 拨号' ],
		[ 'WAN IP', 'WAN IPv4' ],
		[ 'Singapore', 'Singapore · 新加坡' ]
	]) {
		assert.equal(langMap.translateLangString(toZh, en), zh,
			en + ' translates to ' + zh);
		assert.equal(langMap.translateLangString(toZh, zh), zh,
			zh + ' is unchanged when already Chinese');
		assert.equal(langMap.translateLangString(toEn, zh), en,
			zh + ' translates back to ' + en);
		assert.equal(langMap.translateLangString(toEn, en), en,
			en + ' is unchanged when already English');
	}
	assert.equal(langMap.translateLangString(toZh, 'PPPoE (wan)'),
		'PPPoE 拨号 (wan)', 'composite PPPoE label translates once');
	assert.equal(langMap.translateLangString(toZh, 'PPPoE 拨号 (wan)'),
		'PPPoE 拨号 (wan)', 'composite PPPoE label does not stack 拨号');
	assert.equal(langMap.translateLangString(toZh, 'WAN IP (CGNAT)'),
		'WAN IPv4 (CGNAT)', 'composite WAN label translates once');
	assert.equal(langMap.translateLangString(toZh, 'WAN IPv4 (CGNAT)'),
		'WAN IPv4 (CGNAT)', 'composite WAN label does not stack v4');
	assert.equal(langMap.translateLangString(toEn, '东南风 3 级'),
		'SE · force 3', 'pattern result still phrase-translates captured words');
	assert.match(prismJs,
		/const pollLabel = pollInd\.getAttribute\('data-style'\) === 'active'[\s\S]{0,400}pollInd\.textContent = pollText;/,
		'poll indicator label is set in both directions, not only English');
	assert.match(prismJs,
		/const luciCode = String\(code\)\.replace\(\/_\/g, '-'\)/,
		'LuCI catalogue code is hyphenated like dispatcher.lang (zh_Hans → zh-Hans)');
	assert.match(prismJs,
		/\}\)\.catch\(async \(err\) => \{[\s\S]{0,600}try \{ await persist; \}/,
		'catalogue failure waits for the UCI write before deciding on the reload fallback');
	assert.match(prismJs,
		/livePrismDict = mutateDict\(C\.I18N, cats\.prism\);[\s\S]{0,200}liveLuciDict = mutateDict\(window\.TR, cats\.luci\);/,
		'dictionaries mutate in place so later renders follow the new language');
	/* LuCI catalogue keys are hashes of the source strings, not
	   the strings themselves: the text map must never fall back
	   to the key (that printed raw hashes like 25285c6f all over
	   the sidebar in English), and menu titles are recomputed
	   from their English source titles after the switch */
	assert.match(prismJs,
		/add\(srcPrism, dstPrism, true\);\s*\n\s*add\(srcLuci, dstLuci, false\);/,
		'only Prism keys may fall back to the key itself, LuCI hash keys never do');
	assert.match(prismJs,
		/const s = \(src && typeof src\[key\] === 'string' && src\[key\]\) \? src\[key\]\s*\n\s*: \(keyIsSource \? key : null\);/,
		'a missing LuCI entry maps to nothing, never to its hash');
	assert.match(prismJs,
		/if \(C\._navModel && typeof C\.renderNav === 'function'\)\s*\n\s*C\.renderNav\(C\._navModel\);[\s\S]{0,160}C\.setTitle\(C\._titleParts\);/,
		'sidebar and breadcrumb re-render from source titles after a language switch');
	assert.match(read('htdocs/luci-static/resources/menu-prism.js'),
		/sourceTitle: ch\.title,[\s\S]{0,1200}sourceTitle: cat\.title,/,
		'menu model carries English source titles for language re-renders');
	assert.match(read('htdocs/luci-static/prism/dashboard.js'),
		/document\.addEventListener\('prism:languagechange', function \(\) \{\s*\n\s*if \(!state\.destroyed\) paintWeather\(\);\s*\n\s*\}\);/,
		'weather card repaints in the new language without a refetch');
	assert.match(prismJs,
		/if \(persisted\) \{[\s\S]{0,500}sessionStore\.set\('prism\.langSwitch', '1'\);\s*\n\s*window\.location\.reload\(\);/,
		'only a catalogue failure after persisting falls back to the marked reload');
	assert.match(read('htdocs/luci-static/prism/prism.js'),
		/if \(langSwitchReload \|\| sessionStore\.get\('prism\.langSwitch', ''\) === '1'\) \{\s*\n\s*sessionStore\.set\('prism\.langSwitch', ''\);\s*\n\s*return;\s*\n\s*\}/,
		'page entrance is skipped once after the fallback reload');
	/* language switching plays no page animation at all: the marker
	   is captured at script load, entrances are hard-suppressed in
	   CSS, an entrance still running on the outgoing page is stopped
	   at click time, and every entrance trigger respects the flag */
	assert.match(prismJs,
		/const langSwitchReload = sessionStore\.get\('prism\.langSwitch', ''\) === '1';[\s\S]{0,900}if \(langSwitchReload\) suppressPageEnter\(1600\);/,
		'fallback reload suppresses page entrances from script load');
	assert.match(prismJs,
		/const go = \(v, slideMs\) => \{[\s\S]{0,700}suppressPageEnter\(\);/,
		'clicking a language stops any page entrance already running');
	assert.match(shellCss,
		/html\.cb-lang-switching \.cb-page-enter,\s*\nhtml\.cb-lang-switching \.cb-merged-pane-enter,\s*\nhtml\.cb-lang-switching \.cb-nav-enter \.cb-nav-item \{\s*\n\tanimation: none !important;/,
		'no page, pane or sidebar entrance animates during a language switch');
	assert.match(prismJs,
		/function playNavEnter\(el\) \{\s*\n\s*if \(!el \|\| document\.documentElement\.classList\.contains\('cb-lang-switching'\)\) return;/,
		'sidebar entrance never starts during a language switch');
	assert.match(view,
		/const animate = paneInitialized && next !== activePane &&\s*\n\s*!document\.documentElement\.classList\.contains\('cb-lang-switching'\);/,
		'pane entrance never starts during a language switch');
	/* appearance capsule enlarged to the same spec as the capsules
	   behind it: 4px track padding, 30.75px segments, 18px icons */
	assert.match(shellCss, /\.cb-appearance \.cb-seg \{[\s\S]{0,200}gap: 2px;[\s\S]{0,80}padding: 4px;[\s\S]{0,120}border-radius: 999px;[\s\S]{0,60}background: var\(--cb-fill-2\);/,
		'appearance capsule track matches the language / Prism capsules');
	assert.match(shellCss, /\.cb-appearance \.cb-seg::before \{[\s\S]{0,250}width: calc\(\(100% - 12px\) \/ var\(--n\)\);[\s\S]{0,150}border: 1px solid var\(--cb-seg-glass-edge\);[\s\S]{0,120}transform: translateX\(calc\(var\(--i\) \* \(100% \+ 2px\)\)\);/,
		'appearance thumb is the bordered soft-glass pill and steps over the 2px gap');
	assert.match(shellCss, /\.cb-appearance \.cb-seg-btn \{[\s\S]{0,150}height: 30\.75px;[\s\S]{0,80}min-width: 40px;[\s\S]{0,80}border-radius: 999px;/,
		'appearance segments are as tall as the capsule segments behind them');
	assert.match(shellCss, /\.cb-appearance \.cb-seg-btn svg \{ width: 18px; height: 18px; \}/,
		'appearance icons scale up with the capsule');
	assert.match(shellCss, /\.cb-appearance \.cb-seg \{\s*\n\t--n: 3;/,
		'appearance thumb defaults to three segments before JS mounts');
	assert.match(shellCss, /@media \(max-width: 720px\) \{[\s\S]{0,300}\.cb-appearance \.cb-seg-btn \{ min-width: 28px; padding: 0 5px; \}/,
		'phone appearance segments narrow so GitHub stays on the first toolbar row');
	/* capsule labels are short in English only (Dashboard /
	   Settings, so the phone toolbar stays two rows); Chinese
	   keeps the detailed full names (Prism 仪表盘 / Prism 主题)
	   on desktop and phones. The phone toolbar also stays two
	   rows: a shrinkable capsule on row two, and a breadcrumb
	   that ellipsises instead of wrapping GitHub */
	assert.match(view, /const shortLabels = uiLang === 'en';/,
		'only English shortens the capsule labels');
	assert.match(view, /shortLabels\s*\n\s*\? \(key === 'settings' \? tr\('Settings'\) : tr\('Dashboard'\)\)\s*\n\s*: \(key === 'settings' \? tr\('Prism Theme Settings'\) : tr\('Prism Dashboard'\)\)/,
		'Chinese capsule segments carry the detailed full names');
	assert.match(shellCss, /\.cb-merged-seg-label \{\s*\n\tdisplay: block;\s*\n\toverflow: hidden;\s*\n\ttext-overflow: ellipsis;\s*\n\}/,
		'capsule labels are ellipsis-guarded on narrow phones');
	assert.doesNotMatch(shellCss, /cb-merged-seg-full|cb-merged-seg-short/,
		'no full/short label swap left in the shell CSS');
	assert.match(view, /new ResizeObserver\(\(\) => positionSegThumb\(true\)\)\.observe\(seg\)/,
		'capsule thumb re-measures instantly when flex shrink settles');
	assert.match(shellCss, /\.cb-toolbar > \.cb-merged-seg \{ order: 5; flex: 1 1 0; min-width: 0; \}/,
		'phone capsule flexes so refresh and gear stay on row two');
	assert.match(shellCss, /\.cb-toolbar > \.cb-title \{ flex: 1 1 0; min-width: 0; \}/,
		'phone breadcrumb shrinks instead of wrapping GitHub');
	/* tablet portrait: one compact row (Hsia rejected two rows) —
	   tighter gaps/padding and narrower appearance/language
	   segments so the breadcrumb is never crushed to a stub */
	assert.doesNotMatch(shellCss, /@media \(min-width: 721px\) and \(max-width: 1240px\) \{[\s\S]{0,1600}flex-wrap: wrap/,
		'tablet toolbar stays on one row, never wraps');
	assert.match(shellCss, /@media \(min-width: 721px\) and \(max-width: 1240px\) \{[\s\S]{0,1400}\.cb-toolbar \{ gap: 8px; padding-left: 12px; padding-right: 16px; \}/,
		'tablet toolbar compacts its gaps and padding mildly');
	assert.match(shellCss, /@media \(min-width: 721px\) and \(max-width: 1240px\) \{[\s\S]{0,1800}\.cb-crumb-capsule \{ flex: none; \}[\s\S]{0,120}\.cb-title \.cb-crumb-current \{ flex: none; \}/,
		'tablet breadcrumb capsule and current segment never shrink');
	/* Hsia's phone-style fix: tablet language entry is the small
	   round 中/EN button, not the wide flag capsule */
	assert.match(shellCss, /@media \(min-width: 721px\) and \(max-width: 1240px\) \{[\s\S]{0,2400}\.cb-toolbar \.cb-lang-flag, \.cb-toolbar \.cb-lang \.cb-lb \{ display: none; \}[\s\S]{0,300}\.cb-toolbar \.cb-lang \.cb-mini \{/,
		'tablet hides the flag capsule and shows the mini language button');
	assert.match(shellCss, /@media \(min-width: 721px\) and \(max-width: 767px\) \{[\s\S]{0,700}\.cb-toolbar \{ gap: 6px; \}/,
		'narrowest tablet widths compact one notch further');
	assert.match(read('htdocs/luci-static/prism/prism.js'), /mini\.addEventListener\('click', \(\) => \{\s*\n\t			const target = ordered\.find\(\(o\) => o\.code !== currentValue\);/,
		'mini language button resolves its target at click time (switches both ways)');
	assert.match(read('htdocs/luci-static/prism/prism.js'),
		/const ordered = options\.slice\(\)\.sort\([\s\S]{0,200}=== 'zh' \? 0 : 1/,
		'flag capsule order is fixed: 中文 first, English second');
	const shellJs = read('htdocs/luci-static/prism/prism.js');
	assert.match(shellJs, /class: 'cb-crumb-capsule'/,
		'breadcrumb parts are wrapped in a capsule');
	assert.match(shellJs, /'cb-crumb-current'/,
		'current breadcrumb segment is marked for the solid pill');
	assert.match(shellCss, /\.cb-crumb-capsule \{[\s\S]{0,250}border-radius: 999px;[\s\S]{0,80}background: var\(--cb-fill-2\);/,
		'breadcrumb capsule is a grey pill track like the toolbar capsules');
	assert.match(shellCss, /\.cb-title \.cb-crumb-current \{[\s\S]{0,250}border-radius: 999px;[\s\S]{0,80}background: var\(--cb-seg-glass\);/,
		'current page segment is the soft-glass pill inside the breadcrumb capsule');
	const tokensCss = read('styles/01-tokens.css');
	assert.match(tokensCss, /--cb-seg-glass: linear-gradient\(180deg, rgba\(255, 255, 255, \.56\), rgba\(255, 255, 255, \.3\)\);/,
		'light selected segment is translucent white glass');
	assert.match(tokensCss, /--cb-seg-glass: linear-gradient\(180deg, rgba\(28, 32, 46, \.46\), rgba\(28, 32, 46, \.28\)\);/,
		'dark selected segment is translucent dark glass');
	/* internal background feature removed: no module-opacity token,
	   no internal refraction, settings page has no such rows */
	assert.doesNotMatch(tokensCss + shellCss, /--cb-glass-opacity|cb-internal-bg/,
		'no internal-background opacity scaling left in the CSS');
	assert.doesNotMatch(shellJs, /initInternalLiquidGlass|cb-internal-bg-on/,
		'no internal liquid-glass refraction left in prism.js');
	assert.match(tokensCss, /--cb-blur-card: 14px;/,
		'card backdrop blur is a fixed frosted-glass token');
	assert.match(tokensCss, /--cb-sat-card: 170%;/,
		'backdrop saturate is a fixed frosted-glass token');
	assert.match(tokensCss, /--cb-text: #000000;\s*\n\t--cb-text-2: rgba\(0, 0, 0, \.62\);\s*\n\t--cb-text-3: rgba\(0, 0, 0, \.36\);/,
		'light global type is pure black (muted tiers keep alpha)');
	assert.match(tokensCss, /--cb-text: #ffffff;\s*\n\t--cb-text-2: rgba\(255, 255, 255, \.6\);\s*\n\t--cb-text-3: rgba\(255, 255, 255, \.32\);/,
		'dark global type is pure white (muted tiers keep alpha)');
	const buttonsCss = read('styles/07-buttons.css');
	assert.doesNotMatch(buttonsCss, /--btn-fg: var\(--cb-(?:accent|green|red)/,
		'button labels are unified black/white, tinted backgrounds keep the colour');
	assert.match(shellCss, /--cb-nav-active-fg: var\(--cb-text\);/,
		'active sidebar label is black in light, white in dark');
	assert.match(shellCss, /\.cb-foot-reboot:hover[^{]*\{[^}]*color: #ffffff; background: #dc464a; border-color: #dc464a;/,
		'reboot hover is the solid reference red with a white label');
	assert.match(shellCss, /\.cb-foot-logout:hover[^{]*\{[^}]*color: #ffffff; background: #3b82f6; border-color: #3b82f6;/,
		'log-out hover is solid blue with a white label');
	assert.doesNotMatch(shellCss, /:root\[data-darkmode="true"\] \.cb-foot-reboot:hover/,
		'solid red reboot hover is identical in light and dark mode');
	assert.doesNotMatch(shellCss, /:root\[data-darkmode="true"\] \.cb-foot-logout:hover/,
		'solid blue log-out hover is identical in light and dark mode');
	assert.doesNotMatch(shellCss, /\.cb-foot-(?:reboot|logout):hover[^{]*\{[^}]*color: var\(--cb-(?:red|blue|accent)/,
		'bottom capsule hover never colours the label itself');
	assert.match(shellCss, /\[data-indicator="poll-status"\] \{[^}]*border-radius: 999px;/,
		'refresh indicator is a capsule');
	assert.match(shellCss, /\[data-indicator="poll-status"\]\[data-style\]::before \{[^}]*mask: url\("data:image\/svg\+xml,/,
		'refresh capsule carries a refresh glyph instead of a dot');
	assert.match(shellCss, /\[data-indicator="poll-status"\]\[data-style="active"\]::before \{ background: #ffffff; \}/,
		'refresh glyph is white on the solid green capsule');
	assert.match(shellCss, /\[data-indicator="poll-status"\]\[data-style="active"\] \{[^}]*background: #16a34a;[^}]*border-color: #16a34a;[^}]*color: #ffffff;/,
		'refresh capsule is solid green with a white label while polling');
	assert.match(shellCss, /\[data-indicator="poll-status"\]\[data-style="active"\]:hover \{[^}]*background: #15803d;[^}]*color: #ffffff;/,
		'refresh hover deepens the solid green, label stays white');
	assert.match(shellCss, /\[data-indicator="poll-status"\] \{[^}]*background: var\(--cb-card-solid\);[^}]*color: var\(--cb-text\);/,
		'inactive refresh matches the gear: card-solid circle, black/white');
	assert.match(shellCss, /\[data-indicator="poll-status"\]::before,[\s\S]{0,300}background: var\(--cb-text\);/,
		'inactive refresh glyph is black/white like the gear, not grey');
	assert.match(shellCss, /\[data-indicator="poll-status"\]:hover \{\s*transform: translateY\(-2px\) scale\(1\.01\);/,
		'refresh hover lifts like the gear');
	/* day/night switch cross-fades: the class is added (and reflowed)
	   before data-darkmode flips, only on a real change after load */
	assert.match(prismJs, /const animate = prev !== null && prev !== next &&[\s\S]{0,1400}document\.startViewTransition\(flip\)[\s\S]{0,300}classList\.add\('cb-appearance-animating'\);\s*void rootEl\.offsetWidth;/,
		'appearance fade arms before the mode flips, never on first paint');
	assert.match(prismJs, /rootEl\.setAttribute\('data-appearance', v\);[\s\S]{0,900}document\.startViewTransition\(flip\)/,
		'data-appearance lands synchronously, only colours wait for the transition');
	assert.match(read('styles/02-base.css'),
		/html\.cb-appearance-animating \*,[\s\S]{0,300}background-color \.5s ease[\s\S]{0,200}color \.5s ease/,
		'day/night colours cross-fade over .5 s');
	/* touch ghost fix: iOS drops the sticky toolbar blur during the
	   fade, so the bar goes solid (--cb-bg) for the fade on coarse
	   pointers, eases back via its own background-color transition,
	   and touch never takes the View Transition snapshot path */
	assert.match(read('styles/02-base.css'),
		/@media \(pointer: coarse\) \{\s*html\.cb-appearance-animating \.cb-toolbar \{ background: var\(--cb-bg\); \}/,
		'touch day/night fade masks the toolbar solid so under-text cannot ghost through');
	assert.match(shellCss,
		/\.cb-toolbar \{[\s\S]{0,400}transition: border-color \.2s var\(--cb-ease\), background-color \.5s ease;/,
		'toolbar translucency eases back after the fade, no snap');
	assert.match(prismJs,
		/matchMedia\('\(pointer: coarse\)'\)[\s\S]{0,200}document\.startViewTransition && !coarse/,
		'touch devices skip the View Transition snapshot cross-fade');
	assert.doesNotMatch(shellCss, /:root\[data-darkmode="true"\] \[data-indicator="poll-status"\]/,
		'solid green refresh is identical in light and dark mode');
	const segDashCss = read('styles/20-prism-dashboard.css');
	assert.match(segDashCss, /\.pd-tab-active \{ background: var\(--cb-seg-glass\);/,
		'dashboard/weather selected tab uses the soft glass segment');
	assert.match(segDashCss, /\.pd-group-tab-active \{[^}]*background: var\(--cb-seg-glass\);/,
		'client filter selected tab uses the soft glass segment');
	assert.doesNotMatch(segDashCss, /\.pd-(?:badge-ok|lat-badge|signal|down|up) \{[^}]*color: var\(--(?:cb-green|pd-down|pd-up)\)/,
		'dashboard status/rate text is unified black/white');
	assert.match(segDashCss, /\.pd-down \.pd-legend-dot \{ background: var\(--pd-down\);/,
		'traffic legend dot keeps the chart colour');
	assert.match(shellCss, /\.cb-brand-logo \{\s*\n\twidth: 80px;\s*\n\theight: 80px;/,
		'sidebar avatar is enlarged to 80px');
	assert.match(shellCss, /\.cb-brand-text \{[^}]*gap: 4px;/,
		'brand title/subtitle keep breathing room between lines');
	assert.match(shellCss, /\.cb-brand-text strong \{ font-size: 20px; line-height: 1\.2;/,
		'brand hostname type is enlarged with its own line height');
	assert.match(shellCss, /\.cb-brand-text small \{[^}]*font-size: 14px; line-height: 1\.35;/,
		'brand CPU line is enlarged with relaxed line height');
	assert.match(shellCss, /\.cb-nav-link,\s*\n\.cb-nav-head \{[\s\S]{0,400}border-bottom: 1px solid var\(--cb-border\);[\s\S]{0,80}background: transparent;/,
		'sidebar group rows are transparent client-style rows with hairline separators');
	assert.match(shellCss, /\.cb-nav-item \{[\s\S]{0,400}border-bottom: 1px solid var\(--cb-border\);[\s\S]{0,80}background: transparent;/,
		'sidebar sub rows are transparent client-style rows too');
	assert.match(shellCss, /\.cb-nav-item:hover \{[\s\S]{0,200}background: var\(--cb-card-2\);[\s\S]{0,200}transform: translateY\(-2px\);/,
		'sidebar row hover brightens and lifts like a client row');
	assert.match(shellCss, /\.cb-nav-link:hover,[\s\S]{0,200}transform: translateY\(-2px\);/,
		'sidebar group row hover lifts like a client row');
	/* stacked hairline rows must not scale on hover (edges would leave the
	   column alignment) and need a gap so the lift cannot overlap the
	   separator line of the row above */
	assert.doesNotMatch(shellCss, /\.cb-nav-(?:link|head|item):hover \{[^}]*scale\(/,
		'sidebar row hover does not scale out of alignment');
	assert.match(shellCss, /\.cb-nav-link,\s*\n\.cb-nav-head \{[\s\S]{0,400}margin: 0 0 3px;/,
		'sidebar group rows reserve a gap for the hover lift');
	assert.match(shellCss, /\.cb-nav-item \{[\s\S]{0,300}margin: 0 0 3px;/,
		'sidebar sub rows reserve a gap for the hover lift');
	const clientCss = read('styles/20-prism-dashboard.css');
	assert.match(clientCss, /\.pd-client-list \.pd-client-row \{[^}]*margin: 0 0 3px;/,
		'client rows reserve a gap for the hover lift');
	assert.match(clientCss, /\.pd-client-list \.pd-client-row:hover \{ transform: translateY\(-2px\);/,
		'client row hover lifts without the .pd-hover scale');
	/* keyed lists must not move a node already in its slot: appendChild
	   on an existing child removes+reinserts it, restarting the hover
	   lift every poll (heartbeat under a resting cursor) */
	const dashJsKeyed = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(dashJsKeyed, /if \(container\.children\[idx\] !== node\)\s*\n\s*container\.insertBefore\(node, container\.children\[idx\] \|\| null\);/,
		'keyed() only moves a node that is out of place');
	assert.doesNotMatch(dashJsKeyed, /container\.appendChild\(node\); \/\* moves into order \*\//,
		'keyed() never unconditionally re-appends existing nodes');
	assert.match(shellCss, /\.cb-nav-item\.active \{ background: var\(--cb-nav-hover\);/,
		'active sidebar row is one step brighter than hover');
	/* sidebar depth layers: raised group heads + brand tray, recessed
	   sub-menu tray, glass icon chips, panel edge light/shade */
	assert.match(shellCss, /--cb-side-head: linear-gradient\(180deg, rgba\(255, 255, 255, \.1\), rgba\(255, 255, 255, \.04\)\);/,
		'dark sidebar group heads use a raised glass gradient');
	assert.match(shellCss, /\.cb-nav-head \{\s*\n\tborder: 1px solid var\(--cb-side-head-edge\);\s*\n\tbackground: var\(--cb-side-head\);\s*\n\tbox-shadow: var\(--cb-side-lift\);/,
		'group heads sit one layer above sub rows');
	assert.match(shellCss, /\.cb-nav-group\.open > \.cb-nav-items > \.cb-nav-sub \{[\s\S]{0,300}background: var\(--cb-side-tray\);\s*\n\tbox-shadow: var\(--cb-side-inset\);/,
		'open sub rows sit in a recessed tray');
	assert.match(shellCss, /--cb-side-inset: inset 0 1px 0 rgba\(255, 255, 255, \.35\), inset 0 8px 14px -12px rgba\(30, 41, 90, \.16\);/,
		'light recessed tray shadow stays soft');
	assert.match(shellCss, /--cb-side-inset: inset 0 1px 0 rgba\(255, 255, 255, \.05\), inset 0 9px 16px -13px rgba\(0, 0, 0, \.38\);/,
		'dark recessed tray shadow stays soft');
	const settingsJs = read('htdocs/luci-static/resources/prism/settings.js');
	assert.doesNotMatch(settingsJs, /internalBgSection|internalOpacitySection|set_internal_background/,
		'settings page has no internal-background rows');
	assert.match(shellCss, /--cb-nav-fg: #000000;/, 'light sidebar type is pure black');
	assert.match(shellCss, /--cb-nav-fg: #ffffff;/, 'dark sidebar type is pure white');
	assert.match(shellCss, /\.cb-nav-items > \.cb-nav-sub \{[\s\S]{0,300}margin: 0 0 0 14px;\s*\n\tpadding: 0 6px;\s*\n\tborder: 1px solid transparent;[\s\S]{0,200}opacity: 0;/,
		'collapsed tray chrome fully collapses, no dark slot left behind');
	assert.match(shellCss, /\.cb-nav-items \{\s*\n\tdisplay: grid;\s*\n\tgrid-template-rows: 0fr;\s*\n\tvisibility: hidden;/,
		'collapsed sub menu is hidden once closed');
	assert.match(shellCss, /\.cb-nav-ico \{[\s\S]{0,300}border: 0;[\s\S]{0,200}background: transparent;\s*\n\tbox-shadow: none;/,
		'first-level nav icons are bare, no inner frame');
	assert.match(shellCss, /\.cb-nav-ico svg \{ width: 24px; height: 24px;/,
		'expanded first-level icons are enlarged');
	assert.match(shellCss, /\.cb-sub-ico \{[\s\S]{0,300}background: var\(--cb-side-chip\);/,
		'second-level icons keep their glass chip frame');
	assert.match(shellCss, /\.cb-brand \{[\s\S]{0,300}border-radius: 18px;\s*\n\tbackground: var\(--cb-side-head\);/,
		'brand block is a glass tray');
	assert.match(shellCss, /\.cb-sidebar::after \{[\s\S]{0,300}inset 0 1px 0 var\(--cb-side-line-hi\)/,
		'panel rim catches light on top, shade below');
	assert.match(shellCss, /html\.cb-collapsed \.cb-brand-logo \{ width: 58px; height: 58px; \}/,
		'collapsed rail shrinks the avatar so it fits the mini sidebar');
	/* brand card is the sidebar toggle; the arrow button is gone */
	assert.match(shellCss, /\.cb-brand \{[\s\S]{0,200}width: 100%;[\s\S]{0,400}cursor: pointer;/,
		'brand card is a full-width clickable button');
	assert.doesNotMatch(shellCss, /\.cb-collapse[\s{]/,
		'no separate collapse arrow button styles');
	const headerUt = read('ucode/template/themes/prism/header.ut');
	assert.match(headerUt, /<button type="button" class="cb-brand" id="cb-brand"[^>]*aria-controls="cb-sidebar">/,
		'brand card renders as the sidebar toggle button, not a dashboard link');
	assert.doesNotMatch(headerUt, /cb-collapse|class="cb-brand" href=/,
		'header has no collapse arrow and brand is not a link');
	const prismJsBrand = read('htdocs/luci-static/prism/prism.js');
	assert.match(prismJsBrand, /getElementById\('cb-brand'\)[\s\S]{0,600}brand\.addEventListener\('click'/,
		'initShell binds the brand card click');
	assert.match(prismJsBrand, /if \(drawerMode\(\)\) close\(\);\s*\n\s*else \{ C\.sidebar\.toggle\(\);/,
		'brand click closes the drawer on narrow screens, toggles the rail on desktop');
	assert.doesNotMatch(prismJsBrand, /getElementById\('cb-collapse'\)/,
		'no collapse arrow binding remains');
	assert.match(shellCss, /html\.cb-collapsed \.cb-brand \{[^}]*border-color: transparent; background: transparent; box-shadow: none; \}/,
		'collapsed brand card drops its tray frame, avatar only');
	assert.match(shellCss, /html\.cb-collapsed \.cb-nav-head \{[^}]*height: 52px;/,
		'collapsed nav rows are taller, filling the rail');
	assert.match(shellCss, /html\.cb-collapsed \.cb-nav-ico \{ width: 44px; height: 44px;/,
		'collapsed icon slots fill the rail');
	assert.match(shellCss, /html\.cb-collapsed \.cb-nav-ico svg \{ transform: scale\(1\.333\); \}/,
		'collapsed bare icons are enlarged further (24px glyph scaled to 32px, no layout resize)');
	/* collapse/expand morph: one clock, valid visibility delays, no
	   instant justify-content flips teleporting avatar/icons */
	assert.match(shellCss, /--cb-side-dur: \.36s;/, 'morph runs on one 360ms clock');
	assert.doesNotMatch(shellCss, /visibility 0s linear var\(--cb-side-anim\)/,
		'visibility delay never carries the easing (invalid value dropped the whole transition)');
	assert.doesNotMatch(shellCss, /html\.cb-collapsed \.cb-(?:brand|nav-link|nav-head) \{[^}]*justify-content: center/,
		'collapsed centring comes from animated padding, not an instant justify flip');
	assert.match(shellCss, /html\.cb-side-animating \.cb-main \.pd \*,/,
		'inner module transitions freeze during the morph so nothing lags the clock');
	const dashJs = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(dashJs, /cb-side-animating[\s\S]{0,300}topoDeferTimer/,
		'topology redraw defers until the sidebar morph settles');
	assert.match(dashJs, /pendingUpdateTimer/,
		'2s repaint defers while the sidebar morphs');
	assert.match(shellCss, /html\.cb-side-animating[\s\S]{0,400}backdrop-filter: none !important;/,
		'backdrop blur drops during the collapse morph so it does not stutter');
	assert.match(shellCss, /html\.cb-side-animating \.cb-toolbar \{\s*-webkit-backdrop-filter: saturate\(var\(--cb-sat-bar\)\) blur\(var\(--cb-blur-bar\)\) !important;/,
		'sticky toolbar keeps its blur during the morph: scrolled text must not read sharp through the bar');
	assert.match(shellCss, /html\.cb-side-animating \.cb-toolbar \.cb-crumb-current,\s*html\.cb-side-animating \.cb-toolbar \.cb-merged-seg-thumb,\s*html\.cb-side-animating \.cb-toolbar \.cb-lang-flag-thumb \{\s*-webkit-backdrop-filter: blur\(var\(--cb-blur-seg\)\) saturate\(var\(--cb-sat-card\)\) !important;/,
		'toolbar capsule glass segments keep their blur during the morph: dropping it flashed every capsule lighter against the weather card');
	assert.doesNotMatch(shellCss, /^\s*(?:content-visibility|contain-intrinsic-size)\s*:/m,
		'no content-visibility placeholder heights during the morph: they shifted the page and scroll anchoring drifted it further every round trip');
	assert.match(prismJsBrand, /if \(changed && desktop\) keepSideAnchor\(\);/,
		'sidebar toggle anchors the visible card before the width morph');
	assert.match(prismJsBrand, /const anchorTop = anchor\.getBoundingClientRect\(\)\.top;[\s\S]{0,900}window\.scrollBy\(0, delta\)/,
		'anchor hold compensates scrollY so the page stays where it was in both states');
	assert.match(prismJsBrand, /window\.addEventListener\('wheel', cleanup/,
		'user scroll intent cancels the anchor hold instead of fighting it');
	assert.match(prismJsBrand, /cb-side-animating/,
		'sidebar toggle flags the morph for the blur drop');
	assert.doesNotMatch(shellCss, /html\.cb-side-animating[^{]*\{[^}]*(?:--cb-glass-solid|--cb-card-solid|box-shadow: none|text-shadow: none)/,
		'morph drops only backdrop blur: solid surfaces / removed shadows brightened the page for 360ms');
	assert.match(prismJsBrand, /remove\('cb-side-animating'\), 375\)/,
		'blur returns as the morph lands, not as a delayed brightness flash');
	assert.match(shellCss, /--cb-page-dur: 1s;/,
		'all pages share the 1s Fade Slide Up clock');
	assert.match(shellCss, /--cb-page-ease: cubic-bezier\(0\.22, 1, 0\.36, 1\);/,
		'all pages use the Fade Slide Up easing');
	assert.match(shellCss, /--cb-merged-dur: var\(--cb-page-dur\);/,
		'capsule thumb/label ride the same page clock');
	assert.doesNotMatch(shellCss, /cb-merged-pane-in-(?:right|left)|cb-merged-animating|cb-merged-card-in/,
		'old whole-pane rise, blur-drop flag and card stagger stay removed');
	assert.doesNotMatch(shellCss, /cb-merged-cube-in|perspective: 1400px/,
		'3D Cube entrance stays removed');
	assert.match(shellCss, /@keyframes cb-page-fade-up \{\s*from \{ opacity: 0; transform: translateY\(38px\); \}\s*to \{ opacity: 1; transform: translateY\(0\); \}/,
		'Fade Slide Up keyframes use the supplied values verbatim');
	assert.match(shellCss, /\.cb-page-enter,\s*\.cb-merged-pane-enter \{\s*animation: cb-page-fade-up var\(--cb-page-dur\) var\(--cb-page-ease\) backwards;/,
		'every page and the incoming pane fade up on the shared clock');
	assert.match(shellCss, /\.cb-nav-enter \.cb-nav-item \{\s*animation: cb-page-fade-up var\(--cb-page-dur\) var\(--cb-page-ease\) backwards;/,
		'expanding sidebar sub-menu items fade up too');
	assert.match(shellCss, /\.cb-nav-enter \.cb-nav-item:nth-of-type\(12\) \{ animation-delay: \.385s; \}/,
		'sub-menu items stagger in');
	assert.match(prismJsBrand, /C\.initPageEnter = function/,
		'page entrance waits for async view content');
	assert.match(prismJsBrand, /initPageEnter\(document\.getElementById\('maincontent'\)\)/,
		'page entrance is wired into the global shell');
	assert.match(prismJsBrand, /if \(now\) playNavEnter\(grp\);/,
		'expanding a sidebar group plays the item entrance');
	assert.match(prismJsBrand, /if \(items && !wasShown\) playNavEnter\(fly\);/,
		'collapsed-rail flyout items fade up on open');
	assert.match(view, /cb-merged-pane-enter/,
		'pane switch plays the Fade Slide Up entrance');
	assert.match(shellCss, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]{0,300}\.cb-page-enter, \.cb-merged-pane-enter,\s*\.cb-nav-enter \.cb-nav-item \{ animation: none; \}/,
		'Fade Slide Up stops under reduced motion everywhere');
	assert.match(view, /hash === 'settings' \? 'settings' : 'dashboard'/,
		'#settings hash opens the settings pane');
	assert.match(view, /if \(activePane !== 'dashboard'\) return Promise\.resolve\(\);/,
		'dashboard polling pauses while the settings pane shows');
	const dash = read('htdocs/luci-static/prism/dashboard.js');
	assert.doesNotMatch(dash, /if \(merged\) return;/,
		'gear entry mounts on the merged page too (settings row removed)');
	assert.match(view, /querySelectorAll\('\.cb-merged-seg, \.cb-panel-settings-btn'\)/,
		'capsule mount clears any stale capsule and gear first');
	const prism = read('htdocs/luci-static/prism/prism.js');
	assert.match(prism, /typeof opts\.writable === 'function' \? !!opts\.writable\(\)/,
		'panel drawer writable check calls opts.writable (not opts.canWrite)');
	assert.doesNotMatch(prism, /opts\.canWrite\(\)/,
		'no opts.canWrite typo — it killed the Customize panel drawer');
	assert.doesNotMatch(read('styles/03-shell.css'), /\.cb-merged-tab/,
		'no merged tab styles remain');
	assert.match(view, /firstRefresh = provider\.refresh\(\);\s*rendererReady = loadRenderer\(\);/,
		'first paint does not wait for all data sources');
	assert.doesNotMatch(view, /Promise\.all\(\[ loadRenderer\(\), provider\.refresh\(\) \]\)/,
		'load() must not block render on the slowest source');
	/* r12: capsule/hash flipped back but settings stayed on screen —
	 * pane switching must toggle the live DOM panes with hidden AND
	 * inline display, and the hidden rule must win any cascade */
	assert.match(view, /document\.getElementById\('prism-merged-settings'\)/,
		'pane switch looks up the live settings pane');
	assert.match(view, /pane\.style\.setProperty\('display', 'none', 'important'\);/,
		'outgoing pane is hidden inline !important, not by stylesheet alone');
	assert.doesNotMatch(view, /if \(paneInitialized && next === activePane\) return;/,
		'no early return: a desynced visible pane must still switch back');
	assert.match(view, /querySelectorAll\('#prism-dashboard, #prism-merged-settings'\)/,
		'every duplicate pane node is toggled, not just the first id match');
	assert.match(view, /closest\('\.cb-merged-seg-btn\[data-pane\]'\)/,
		'delegated capsule clicks survive replaced/cloned segment buttons');
	assert.match(view, /addEventListener\('hashchange'/,
		'#dashboard/#settings hash changes switch panes too');
	assert.match(shellCss, /\.cb-merged-pane\[hidden\][^{]*\{ display: none !important; \}/,
		'hidden merged pane always wins the cascade');
	const dashCss = read('styles/20-prism-dashboard.css');
	assert.doesNotMatch(dashCss, /^\.pd-city-preset-btn:hover \{[^}]*transform/m,
		'weather drawer preset buttons do not lift/jitter on hover');
	assert.doesNotMatch(dashCss, /^\.pd-weather-now-loc:hover \{[^}]*transform/m,
		'weather city pill does not lift/jitter on hover');
	assert.match(dashCss, /\.pd-drawer button:hover[^{]*\{ transform: none; \}/,
		'all drawer buttons stay put on hover');
});

test('device label: real model wins, DMI placeholder falls back to CPU line', () => {
	const vm = require('node:vm');
	const sandbox = { window: {}, document: {} };
	vm.runInNewContext(read('htdocs/luci-static/prism/dashboard.js'), sandbox);
	const internals = sandbox.window.PrismDashboard._internals;
	const board = { model: 'Default string Default string', release: { target: 'x86/64' } };
	assert.equal(internals.deviceLabel(board, 'Intel(R) N150 x 4C 4T'),
		'Intel(R) N150 x 4C 4T');
	assert.equal(internals.deviceLabel(board, ''), 'x86/64');
	assert.equal(internals.deviceLabel({ model: 'Xiaomi Redmi Router AX6000' },
		'Intel(R) N150 x 4C 4T'), 'Xiaomi Redmi Router AX6000');
	assert.equal(internals.deviceLabel({ model: 'To be filled by O.E.M.' }, ''), null);
	const model = internals.buildModel({ board }, { deviceLabel: 'Intel(R) N150 x 4C 4T' });
	assert.equal(model.model, 'Intel(R) N150 x 4C 4T',
		'hero/topology model must match the sidebar label');
	const view = read('htdocs/luci-static/resources/view/prism/dashboard.js');
	assert.match(view, /dataset\.deviceLabel/,
		'view passes the template device label to the renderer');
});

test('topology branches are LAN and Wi-Fi, split by real access kind', () => {
	const vm = require('node:vm');
	const sandbox = { window: {}, document: {} };
	vm.runInNewContext(read('htdocs/luci-static/prism/dashboard.js'), sandbox);
	const internals = sandbox.window.PrismDashboard._internals;
	const lease = (hostname, ipaddr, macaddr) => ({ hostname, ipaddr, macaddr, expires: 3600 });
	const model = internals.buildModel({
		board: { hostname: 'ImmortalWrt', model: 'Default string Default string',
			release: { target: 'x86/64' } },
		interfaces: [
			{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan',
				'ipv4-address': [{ address: '192.168.100.1', mask: 24 }] },
			{ interface: 'wan', up: true, proto: 'pppoe', device: 'eth0', l3_device: 'pppoe-wan',
				'ipv4-address': [{ address: '10.4.0.149', mask: 32 }] }
		],
		devices: { 'br-lan': { type: 'bridge', 'bridge-members': ['eth1', 'eth2', 'phy0-ap0'] } },
		leases: { dhcp_leases: [
			lease('iPhone-15', '192.168.100.23', 'a6:83:e7:2c:91:0f'),   /* Wi-Fi, Apple */
			lease('zhimi-airpurifier', '192.168.100.110', '8c:d0:b2:8a:2f:01'), /* Wi-Fi, Xiaomi */
			lease('DESKTOP-7Q2K', '192.168.100.20', 'e4:c7:67:12:7d:c4'), /* wired, PC */
			lease('MacBook-Air', '192.168.100.31', 'f0:ee:7a:91:aa:12'),  /* unknown, Apple */
			lease('container', '172.17.0.2', '02:42:ac:11:00:02'),       /* Docker: filtered */
			lease('old-phone', '192.168.100.44', 'a6:83:e7:2c:91:99')    /* inactive lease */
		] },
		stations: [
			{ ifname: 'phy1-ap0', mac: 'a6:83:e7:2c:91:0f', signal: -48 },
			{ ifname: 'phy0-ap0', mac: '8c:d0:b2:8a:2f:01', signal: -71 }
		],
		topologyWired: { hosts: [{ mac: 'e4:c7:67:12:7d:c4', port: 'eth1', seen: 12 }] },
		neighbors: 'IP address       HW type     Flags       HW address            Mask     Device\n' +
			'192.168.100.31   0x1         0x2         f0:ee:7a:91:aa:12     *        br-lan\n' +
			'172.17.0.2       0x1         0x2         02:42:ac:11:00:02     *        docker0\n',
		wireless: {
			radio0: { up: true, config: { band: '2g', channel: '6' }, interfaces: [
				{ ifname: 'phy0-ap0', config: { mode: 'ap', ssid: 'Home' } } ] },
			radio1: { up: true, config: { band: '5g', channel: '149' }, interfaces: [
				{ ifname: 'phy1-ap0', config: { mode: 'ap', ssid: 'Home-5G' } } ] }
		},
		openclash: { present: true, running: true, mode: 'rule', node: 'HK-01', delay: 247 }
	}, { deviceLabel: 'Intel(R) N150 x 4C 4T' });
	assert.equal(model.model, 'Intel(R) N150 x 4C 4T',
		'core node label falls back to the CPU line, never Default string');

	assert.equal(model.clients.length, 5, 'Docker container is not a LAN client');
	assert.equal(model.clients.filter((c) => c.active).length, 4,
		'bare lease without station/FDB/ARP evidence is inactive');
	const branches = internals.topologyBranches(model);
	assert.equal(branches.map((b) => b.title).join(','), 'LAN,Wi-Fi',
		'topology shows LAN and Wi-Fi branches only, no OpenClash node');
	assert.ok(!JSON.stringify(branches).includes('OpenClash'));
	const [lan, wifi] = branches;
	assert.equal(lan.badge, '1 devices', 'LAN badge counts wired active clients');
	assert.equal(lan.lines.length, 0, 'LAN node shows name + badge only, no detail lines');
	assert.equal(wifi.badge, '2 devices', 'Wi-Fi counts assoclist-confirmed clients');
	assert.equal(wifi.lines.join(','), '2.4 GHz \u00b7 5 GHz',
		'Wi-Fi node shows bands when no generation is proven');
	assert.ok(!JSON.stringify(branches).includes('br-lan') &&
		!JSON.stringify(branches).includes('Home'),
		'branch nodes carry no bridge/SSID detail');
	/* one merged brand-leaf group generated from the brands actually
	 * present among active clients (here Apple + Xiaomi; the unbranded
	 * desktop aggregates into "Other devices", always last), with
	 * total counts over the same active clients as the online list,
	 * regardless of access kind (inactive old-phone excluded;
	 * unknown-access MacBook counted in its brand total, matching the
	 * rows the leaf click terminal drawer shows). Branches themselves
	 * carry no leaves; each leaf records the branch(es) its terminals
	 * really arrive on, and only those links are drawn. */
	assert.ok(!('leaves' in lan) && !('leaves' in wifi),
		'branches carry no per-branch leaves');
	const leaves = internals.topologyLeaves(model);
	assert.equal(leaves.map((l) => [l.title, l.group, l.access, l.sub].join('|')).join(','),
		'Apple ecosystem|apple|online|2 devices \u2192,' +
		'Xiaomi smart home|xiaomi|online|1 devices \u2192,' +
		'Other devices|other|online|1 devices \u2192');
	/* dynamic brands: whatever brands the active clients have get a
	 * leaf (Samsung / OPPO / Huawei here, with their glyphs), sorted
	 * by count, unknown aggregated last, inactive brands absent; the
	 * leaf key is exactly what the client-list filter matches on */
	const dynClients = [
		{ active: true, group: 'pc', brand: 'Samsung', brandKey: 'samsung', brandGlyph: { m: 'S', bg: '#1428A0' } },
		{ active: true, group: 'pc', brand: 'Samsung', brandKey: 'samsung', brandGlyph: { m: 'S', bg: '#1428A0' } },
		{ active: true, group: 'pc', brand: 'OPPO', brandKey: 'oppo', brandGlyph: { m: 'O', bg: '#2D683D' } },
		{ active: true, group: 'pc', brand: 'Huawei', brandKey: 'huawei', brandGlyph: { p: 'M0 0h24v24H0z', bg: '#FF0000' } },
		{ active: true, group: 'apple', brand: null, brandKey: null, brandGlyph: null },
		{ active: true, group: 'pc', brand: null, brandKey: null, brandGlyph: null },
		{ active: true, group: 'pc', brand: null, brandKey: null, brandGlyph: null },
		{ active: false, group: 'pc', brand: 'vivo', brandKey: 'vivo', brandGlyph: { m: 'v' } }
	];
	const dynLeaves = internals.topologyLeaves({ clients: dynClients });
	assert.equal(dynLeaves.map((l) => [l.title, l.group, l.sub].join('|')).join(','),
		'Samsung|samsung|2 devices \u2192,' +
		'Apple ecosystem|apple|1 devices \u2192,' +
		'Huawei|huawei|1 devices \u2192,' +
		'OPPO|oppo|1 devices \u2192,' +
		'Other devices|other|2 devices \u2192',
		'leaves follow the actual active brands, other last, inactive excluded');
	assert.equal(dynLeaves[0].glyph.m, 'S', 'leaf carries the brand glyph for its icon');
	assert.equal(dynLeaves[2].glyph.bg, '#FF0000');
	dynLeaves.forEach((leaf) => {
		const rows = dynClients.filter((c) => c.active &&
			internals.clientBrandKey(c) === leaf.group).length;
		assert.equal(leaf.sub, rows + ' devices \u2192',
			'leaf count matches the terminal drawer rows: ' + leaf.title);
	});
	assert.equal(internals.topologyLeaves({ clients: [] })[0].group, 'other',
		'no active clients still shows a single other-devices leaf');
	assert.equal(internals.topologyLeaves({ clients: [] })[0].branches.length, 0,
		'empty other leaf carries an empty branch list, never undefined');
	/* leaf branches follow real access: Apple here is one Wi-Fi
	 * iPhone plus one unknown-access MacBook, so both possible paths
	 * stay; Xiaomi is Wi-Fi only; the wired desktop is LAN only */
	const leafBranches = Object.fromEntries(leaves.map((l) => [l.group, l.branches]));
	assert.equal(leafBranches.apple.slice().sort().join(','), 'lan,wifi',
		'unknown-access terminal keeps both possible branches');
	assert.equal(leafBranches.xiaomi.join(','), 'wifi',
		'Wi-Fi-only group links from Wi-Fi only');
	assert.equal(leafBranches.other.join(','), 'lan',
		'wired-only group links from LAN only');
	/* associated-path highlight: hovering a leaf lights its branch,
	 * core and WAN; hovering a branch lights the leaves reachable
	 * through it; hovering WAN/core lights the whole downstream */
	const graph = {
		wan: ['wan:wan'], branches: ['lan', 'wifi'],
		leaves: [
			{ id: 'leaf:apple', branches: ['lan', 'wifi'] },
			{ id: 'leaf:xiaomi', branches: ['wifi'] },
			{ id: 'leaf:other', branches: ['lan'] }
		]
	};
	const leafPath = internals.topologyHighlightPath(graph, 'leaf:xiaomi');
	assert.equal(leafPath.nodes.slice().sort().join(','),
		'branch:wifi,core,leaf:xiaomi,wan:wan',
		'leaf hover lights WAN, core and its own branch only');
	assert.equal(leafPath.links.slice().sort().join(','),
		'branch:wifi>leaf:xiaomi,core>branch:wifi,wan:wan>core',
		'leaf hover lights exactly its link chain');
	const branchPath = internals.topologyHighlightPath(graph, 'branch:lan');
	assert.equal(branchPath.nodes.slice().sort().join(','),
		'branch:lan,core,leaf:apple,leaf:other,wan:wan',
		'branch hover lights leaves reachable through that branch');
	assert.ok(!branchPath.nodes.includes('leaf:xiaomi'),
		'Wi-Fi-only leaf stays dim on LAN hover');
	const corePath = internals.topologyHighlightPath(graph, 'core');
	assert.equal(corePath.nodes.length, 7, 'core hover lights every node');
	assert.equal(corePath.links.length, 7, 'core hover lights every link');
	const noPath = internals.topologyHighlightPath(graph, 'leaf:nope');
	assert.equal(noPath.nodes.length + noPath.links.length, 0,
		'unknown node highlights nothing');
	/* leaf link colours follow the brand, not the branch: Apple
	 * graphite, Xiaomi orange, Espressif red, HP blue in light mode,
	 * with a lifted tone for dark mode (graphite/navy would vanish
	 * on the dark card, pale yellow/green is deepened for light) */
	const colorLeaves = internals.topologyLeaves({ clients: [
		{ active: true, group: 'apple', brand: 'Apple', brandKey: 'apple', brandGlyph: { p: 'M0 0h24v24H0z', inv: true } },
		{ active: true, group: 'xiaomi', brand: 'Xiaomi', brandKey: 'xiaomi', brandGlyph: { p: 'M0 0h24v24H0z', bg: '#FF6900' } },
		{ active: true, group: 'pc', brand: 'Espressif', brandKey: 'espressif', brandGlyph: { p: 'M0 0h24v24H0z', bg: '#E7352C' } },
		{ active: true, group: 'pc', brand: 'HP', brandKey: 'hp', brandGlyph: { p: 'M0 0h24v24H0z', bg: '#0096D6' } },
		{ active: true, group: 'pc', brand: null, brandKey: null, brandGlyph: null }
	] });
	const leafColor = Object.fromEntries(colorLeaves.map((l) => [l.group, l]));
	assert.equal(leafColor.apple.color, '#3a3a3c', 'Apple leaf link is graphite');
	assert.equal(leafColor.xiaomi.color, '#ff6900', 'Xiaomi leaf link is brand orange');
	assert.equal(leafColor.espressif.color, '#e7352c', 'Espressif leaf link is brand red');
	assert.equal(leafColor.hp.color, '#0096d6', 'HP leaf link is brand blue');
	assert.equal(new Set(colorLeaves.map((l) => l.color)).size, colorLeaves.length,
		'every leaf link colour is distinct');
	for (const leaf of colorLeaves) {
		assert.match(leaf.color, /^#[0-9a-f]{6}$/);
		assert.match(leaf.colorDark, /^#[0-9a-f]{6}$/);
	}
	assert.notEqual(leafColor.apple.colorDark, leafColor.apple.color,
		'graphite is lifted for dark mode');
	assert.equal(internals.brandLinkColors('samsung', 'Samsung', { bg: '#1428A0' }).light,
		'#1428a0', 'Samsung navy kept in light mode');
	assert.notEqual(internals.brandLinkColors('samsung', 'Samsung', { bg: '#1428A0' }).dark,
		'#1428a0', 'Samsung navy lifted in dark mode');
	assert.notEqual(internals.brandLinkColors('realme', 'realme', { bg: '#FFC915' }).light,
		'#ffc915', 'pale realme yellow deepened for the light card');
	/* brand leaves fold by default: many brands show only the
	 * first few, a list barely over the limit stays whole, and
	 * expanding reveals every leaf */
	const manyLeaves = Array.from({ length: 11 }, (_, i) => ({ group: 'b' + i }));
	const folded = internals.visibleTopologyLeaves(manyLeaves, false);
	assert.equal(folded.leaves.length, 4, 'folded leaves show the first few brands');
	assert.equal(folded.hidden, 7, 'folded leaves count the hidden brands');
	assert.equal(folded.collapsible, true);
	const unfolded = internals.visibleTopologyLeaves(manyLeaves, true);
	assert.equal(unfolded.leaves.length, 11, 'expanded leaves show every brand');
	assert.equal(unfolded.hidden, 0);
	assert.equal(unfolded.collapsible, true, 'expanded list can fold back');
	assert.equal(internals.visibleTopologyLeaves(manyLeaves.slice(0, 5), false).collapsible,
		false, 'five brands are shown whole, no toggle hiding one leaf');
	assert.equal(internals.visibleTopologyLeaves(manyLeaves.slice(0, 5), false).leaves.length, 5);
	assert.equal(internals.visibleTopologyLeaves(manyLeaves.slice(0, 3), false).collapsible, false);
	assert.ok(!JSON.stringify(branches).match(/Wired clients|Wireless clients/),
		'no wired/wireless terminal leaves in the topology');
	/* client header: title is Clients; all/wired/wireless and
	 * online/offline (offline lists the inactive devices) share
	 * one merged capsule next to search, in that order; leaf
	 * clicks open the group terminal drawer instead of filtering
	 * the client list */
	const dashSource = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(dashSource, /\['online', 'offline'\]/,
		'status capsule is online/offline');
	assert.match(dashSource, /\['all', 'wired', 'wifi'\]/,
		'access tabs are all/wired/wireless');
	assert.match(dashSource, /pd-clients-card', t\('Clients'\)/,
		'clients card title is Clients');
	assert.match(dashSource, /pd-client-filter-bar/,
		'access and status tabs share one merged capsule');
	assert.ok(dashSource.indexOf("['all', 'wired', 'wifi']") <
		dashSource.indexOf("['online', 'offline']"),
		'merged capsule order is all/wired/wireless then online/offline');
	assert.match(dashSource, /pd-client-filter-sep/,
		'merged capsule halves are split by a divider');
	assert.match(dashSource, /state\.clientAccess !== 'all'/,
		'access tabs filter the client list');
	assert.match(dashSource, /offlineClients = allClients \? allClients\.filter\(function \(c\) \{\s*return !isActiveClient\(c\);/,
		'offline tab shows the inactive devices');
	assert.match(dashSource, /openDrawer\('topology-group', leafEl\.dataset\.group\)/,
		'leaf click opens the group terminal drawer');
	assert.match(dashSource, /state\.drawer\.kind === 'topology-group'\) paintTopologyGroupDrawer\(model\)/,
		'topology-group drawer paints from the live model');
	assert.match(dashSource, /isActiveClient\(c\) && clientBrandKey\(c\) === key/,
		'group drawer lists the same active clients the leaf counts');
	assert.doesNotMatch(dashSource, /setClientGroup|state\.clientBrand/,
		'leaf clicks no longer filter the client list by brand');
	assert.match(dashSource, /glyphAvatar\(leaf\.glyph/,
		'topology leaves show the brand icon');
	/* mainstream brands carry real glyph paths, not letter monograms */
	const brandData = JSON.parse(read('htdocs/luci-static/prism/brands.js')
		.match(/C\.BRAND_DATA = (\{.*\});/)[1]);
	for (const key of ['samsung', 'oppo', 'vivo', 'honor', 'sony',
		'lenovo', 'asus', 'synology', 'roku'])
		assert.ok(brandData.brands[key].p && !brandData.brands[key].m,
			key + ' uses its brand glyph, not a letter');
	assert.match(dashSource, /topoLeavesExpanded: false/,
		'brand leaves start folded');
	assert.match(dashSource, /visibleTopologyLeaves\(\s*topologyLeaves\(model, isActiveClient\), state\.topoLeavesExpanded\)/,
		'painted leaves go through the fold helper');
	assert.doesNotMatch(dashSource, /Collapse branches|Expand branches|topoCollapsed|pd-leaf-toggle/,
		'no collapse-branches button or expand row under the leaves');
	assert.match(dashSource, /connCapsule, natCapsule, leavesToggleBtn/,
		'leaf expand/collapse control sits at the topology header right');
	assert.match(dashSource, /leavesToggleBtn\.hidden = !collapsible/,
		'leaf toggle hides when there is nothing to fold');
	assert.match(dashSource, /t\('Expand'\) \+ ' \\u00b7 ' \+ t\('\+\%d more', leafView\.hidden\)/,
		'folded toggle label shows how many brands are hidden');
	assert.match(dashSource, /'\\u25b4 ' \+ t\('Show less'\)/,
		'expanded toggle label collapses the leaves');
	assert.match(dashSource, /\(leafData\.branches \|\| \[\]\)\.indexOf\(b\.kind\) < 0\) return;/,
		'branch links are drawn only for branches the group really uses');
	assert.match(dashSource, /data-topo-node/,
		'topology nodes carry highlight ids');
	assert.doesNotMatch(dashSource, /\[addr, \[i\.interface, i\.l3_device/,
		'WAN topology node shows no address/interface sublines');
	assert.doesNotMatch(dashSource, /class: 'pd-node-line', text:\s*\[model\.model/,
		'core topology node shows no CPU/model subline');
	assert.doesNotMatch(dashSource, /netTiles\.proto\.sub\.textContent = wan\.up/,
		'connection-type tile shows no Connected/Not connected subline');
	assert.match(dashSource, /pd-dot ' \+ \(wan\.up \? 'pd-dot-ok' : 'pd-dot-off'\)/,
		'connection-type status is the dot only: green when up, red when down');
	assert.doesNotMatch(dashSource, /netTiles\.wan4\.sub\.textContent = v4/,
		'WAN IPv4 tile shows no mask/CGNAT subline');
	assert.doesNotMatch(dashSource, /'PD ' \+ model\.prefixes/,
		'IPv4 / IPv6 tile shows no PD prefix subline');
	assert.doesNotMatch(dashSource, /Dual stack/,
		'IPv4 / IPv6 tile shows the addresses, not a dual-stack label');
	assert.match(dashSource, /wan6: tile\('IPv4 \/ IPv6'\)/,
		'last internet tile is labelled IPv4 / IPv6');
	assert.match(dashSource, /var egressV4 = model\.egressIp \|\| \(v4 \? v4\.address : null\)/,
		'egress IPv4 is the public address, interface address only as fallback');
	assert.match(dashSource, /parseIPv4\(cand\) && !isPublicIPv4\(cand\)/,
		'internal WAN address means a valid private/CGNAT interface address');
	assert.match(dashSource, /var wanTileV4 = internalV4 \|\| egressV4/,
		'WAN IPv4 tile shows the internal address when there is one, else the public egress');
	assert.match(dashSource, /var ipLines = \[egressV4, v6 \? v6\.address : null\]/,
		'last tile shows egress IPv4 and IPv6 together, IPv4 alone without IPv6');
	assert.match(dashSource, /function normalizeEgressIp[\s\S]{0,300}isPublicIPv4\(ip\)/,
		'egress address is validated as public before display');
	assert.match(dashSource, /o\[0\] === 100 && o\[1\] >= 64 && o\[1\] <= 127/,
		'CGNAT addresses are never accepted as the egress address');
	assert.match(dashSource, /class: 'pd-ip-line', text: addr/,
		'each address gets its own line in the tile');
	assert.match(dashSource, /netTiles\.wan6\.el\.appendChild\(copyButton\(function \(\) \{ return copyValues\.ip; \}, 'IPv4 \/ IPv6'\)\)/,
		'IPv4 / IPv6 tile has a copy button');
	assert.match(dashSource, /copyValues\.ip = ipLines\.length \? ipLines\.join\('\\n'\) : null/,
		'copying the dual-stack tile copies egress IPv4 and IPv6, one per line');
	assert.match(dashSource, /copyValues\.wan4 = wanTileV4/,
		'WAN tile copy follows the displayed internal-or-egress address');
	assert.match(dashSource, /netTiles\.dns\.el\.appendChild\(copyButton\(function \(\) \{ return copyValues\.dns; \}, t\('DNS servers'\)\)\)/,
		'DNS tile has a copy button in its top-right corner');
	assert.match(dashSource, /copyValues\.dns = model\.dns\.length \? model\.dns\.join\('\\n'\) : null/,
		'copying the DNS tile copies every DNS server, one per line');
	assert.match(dashSource, /data-topo-link/,
		'topology links carry highlight ids');
	assert.match(dashSource, /pointerover[\s\S]{0,200}setTopoHighlight/,
		'hovering a topology node highlights its associated path');
	assert.match(dashSource, /class: 'pd-link-dot'[^}]*opacity: 0/,
		'flow dots start invisible so a not-yet-started SMIL motion leaves no blob at the canvas origin');
	assert.match(dashSource, /attributeName: 'opacity', values: '0;1;1'/,
		'flow dots fade in via SMIL in lockstep with their motion');
	/* leaf links gradient from the branch colour into the brand
	 * colour, dots take the brand colour, dark mode swaps the tone */
	assert.match(dashSource, /linearGradient[\s\S]{0,600}pd-link-grad-from[\s\S]{0,300}pd-link-grad-to/,
		'leaf links draw a branch-to-brand gradient');
	assert.match(dashSource, /--pd-link-brand-dark/,
		'leaf links carry a dark-mode brand tone');
	const topoCss = read('styles/20-prism-dashboard.css');
	assert.match(topoCss, /\.pd-net-card \.pd-tile:last-child \.pd-tile-value \{[^}]*font-size: 15px;[^}]*font-weight: 750;/,
		'IPv4 / IPv6 tile value uses the shared internet-tile type size');
	assert.match(topoCss, /\.pd-net-card \.pd-tile \.pd-chip,\s*\.pd-net-card \.pd-lat-badge,\s*\.pd-net-card \.pd-tile-side \{[^}]*color: var\(--cb-text\);[^}]*font-size: 15px;[^}]*font-weight: 750;/,
		'DNS addresses, latency badge and loss text share the tile value font, black in light and white in dark');
	assert.match(topoCss, /\.pd-net-card \.pd-tile \.pd-chip \{[^}]*padding: 0;[^}]*border: 0;[^}]*background: transparent;[^}]*box-shadow: none;/,
		'DNS addresses have no chip frame, fill or padding');
	assert.match(topoCss, /\.pd-net-card \.pd-tile \.pd-chip:hover \{[^}]*background: transparent;[^}]*transform: none;/,
		'hovering a DNS address does not restore a frame or lift it');
	assert.match(topoCss, /\.pd-link-grad-to \{ stop-color: var\(--pd-link-color\); \}/,
		'gradient lands on the brand colour');
	assert.match(topoCss, /:root\[data-darkmode="true"\] \.pd-link-leaf \{[\s\S]{0,120}--pd-link-brand-dark/,
		'dark mode recolours leaf links without a redraw');
	assert.match(topoCss, /\.pd-link-leaf \.pd-link-dot \{ fill: var\(--pd-link-color\); color: var\(--pd-link-color\); \}/,
		'travelling dots take the leaf brand colour');
	assert.match(topoCss, /\.pd-link-stream \{[\s\S]{0,160}animation: pd-flow/,
		'flow dash animation kept');
	assert.match(topoCss, /\.pd-topo-highlighting \.pd-node,[\s\S]{0,120}opacity: \.34;/,
		'unrelated topology nodes dim while a path is highlighted');
	assert.match(topoCss, /\.pd-topo-highlighting \.pd-link \{ opacity: \.10; \}/,
		'unrelated topology links dim while a path is highlighted');
	assert.match(topoCss, /\.pd-topo-terminal-rate \{[\s\S]{0,200}color: var\(--cb-text\);/,
		'terminal rate text is pure black/white, never blue');
	assert.match(topoCss, /\.pd-topo-terminal-name \{[\s\S]{0,120}color: var\(--cb-text\);/,
		'terminal name text is pure black/white');
	assert.match(topoCss, /\.pd-topo-terminal-sub \{[\s\S]{0,120}color: var\(--cb-text-2\);/,
		'terminal detail text is black/white at reduced alpha only');
	/* USB icon is the standard trident (circle/arrow/square) */
	assert.match(dashSource, /standard USB trident/);
	/* LAN / Wi-Fi nodes: name + badge row vertically centered */
	const dashCss = read('styles/20-prism-dashboard.css');
	assert.match(dashCss, /\.pd-node-slot \{ flex: 1; display: flex;/,
		'branch slots fill the column height');
	assert.match(dashCss, /\.pd-node-lan \.pd-node-head, \.pd-node-wifi \.pd-node-head \{ margin-bottom: 4px; \}/,
		'LAN/Wi-Fi head has no bottom margin offsetting the centering');

	/* no wireless hardware/data: Wi-Fi branch says so instead of inventing */
	const bare = internals.buildModel({ leases: { dhcp_leases: [] } });
	const bareBranches = internals.topologyBranches(bare);
	assert.equal(bareBranches.map((b) => b.title).join(','), 'LAN,Wi-Fi');
	assert.equal(bareBranches[1].badge, 'No built-in Wi-Fi',
		'no own AP: branch says so, without implying no Wi-Fi clients');
	assert.equal(bareBranches[1].lines.length, 0, 'no detail line even without wireless');
	/* soft router with no wireless of its own + downstream AP:
	 * FDB/ARP clients are NOT labelled wired — wired and
	 * downstream-AP Wi-Fi cannot be told apart from the LAN side */
	const apModel = internals.buildModel({
		interfaces: [
			{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan',
				'ipv4-address': [{ address: '192.168.100.1', mask: 24 }] },
			{ interface: 'wan', up: true, proto: 'pppoe', device: 'eth0', l3_device: 'pppoe-wan',
				'ipv4-address': [{ address: '10.4.0.149', mask: 32 }] }
		],
		leases: { dhcp_leases: [
			lease('iPhone-15', '192.168.100.23', 'a6:83:e7:2c:91:0f'),
			lease('DESKTOP-7Q2K', '192.168.100.20', 'e4:c7:67:12:7d:c4')
		] },
		topologyWired: { hosts: [
			{ mac: 'a6:83:e7:2c:91:0f', port: 'eth1', seen: 5 },
			{ mac: 'e4:c7:67:12:7d:c4', port: 'eth1', seen: 5 }
		] },
		neighbors: 'IP address       HW type     Flags       HW address            Mask     Device\n' +
			'192.168.100.23   0x1         0x2         a6:83:e7:2c:91:0f     *        br-lan\n'
	}, { deviceLabel: 'Intel(R) N150 x 4C 4T' });
	assert.ok(apModel.clients.every((c) => c.access.kind === 'unknown' &&
		c.access.label === 'Unknown / via AP'),
		'no own AP: LAN-side clients are unknown/via AP, never wired');
	const apBranches = internals.topologyBranches(apModel);
	assert.equal(apBranches[0].badge, '2 devices',
		'LAN badge counts every LAN-side client when there is no own AP');
	assert.equal(apBranches[1].badge, 'No built-in Wi-Fi');
	/* downstream AP report: reported station is Wi-Fi with SSID/band/
	 * signal/AP name; the LAN-side client absent from the fresh
	 * report is wired; topology counts split LAN vs Wi-Fi */
	const reportedModel = internals.buildModel({
		interfaces: [
			{ interface: 'lan', up: true, proto: 'static', device: 'br-lan', l3_device: 'br-lan',
				'ipv4-address': [{ address: '192.168.100.1', mask: 24 }] }
		],
		leases: { dhcp_leases: [
			lease('iPhone-15', '192.168.100.23', 'a6:83:e7:2c:91:0f'),
			lease('DESKTOP-7Q2K', '192.168.100.20', 'e4:c7:67:12:7d:c4')
		] },
		neighbors: 'IP address       HW type     Flags       HW address            Mask     Device\n' +
			'192.168.100.23   0x1         0x2         a6:83:e7:2c:91:0f     *        br-lan\n' +
			'192.168.100.20   0x1         0x2         e4:c7:67:12:7d:c4     *        br-lan\n',
		devices: { 'br-lan': { type: 'bridge', 'bridge-members': ['eth1'] },
			eth1: { devtype: 'ethernet', carrier: true, speed: '1000F' } },
		apStations: { available: true, aps: [{ name: 'xiaomi-ap', age: 7, stations: [
			{ mac: 'a6:83:e7:2c:91:0f', ssid: 'Home-5G', band: '5g', signal: -58, gen: 'wifi6' }
		] }] }
	});
	const iphone = reportedModel.clients.find((c) => c.name === 'iPhone-15');
	const desktop = reportedModel.clients.find((c) => c.name === 'DESKTOP-7Q2K');
	assert.equal(iphone.access.kind, 'wifi', 'AP-reported station is Wi-Fi');
	assert.match(iphone.access.label, /5 GHz/, 'Wi-Fi label carries the band');
	assert.match(iphone.access.sub, /Home-5G.*-58 dBm.*xiaomi-ap/,
		'Wi-Fi sub carries SSID, signal and AP name');
	assert.equal(iphone.active, true, 'AP-reported station counts as active');
	assert.equal(desktop.access.kind, 'wired',
		'LAN-side client absent from a fresh AP report is wired');
	const reportedBranches = internals.topologyBranches(reportedModel);
	assert.equal(reportedBranches[0].badge, '1 devices', 'LAN badge counts wired only');
	assert.equal(reportedBranches[1].badge, '1 devices', 'Wi-Fi badge counts reported');
	assert.equal(reportedBranches[0].lines.join(','), '1G',
		'LAN node shows its port speed');
	assert.equal(reportedBranches[1].lines.join(','), 'WiFi 6',
		'Wi-Fi node shows the generation from the AP report');
	/* stale report (>180 s) is ignored: back to unknown/via AP */
	assert.equal(internals.normalizeApStations(
		{ aps: [{ name: 'xiaomi-ap', age: 999, stations: [] }] }), null,
		'stale AP report dropped');
	assert.equal(internals.normalizeApStations({ available: false, aps: [] }), null,
		'no report: null, not an empty Wi-Fi list');
	/* negative age (router clock stepped back) is clamped, not
	 * dropped: backend already judged freshness */
	const futureAge = internals.normalizeApStations(
		{ aps: [{ name: 'xiaomi-ap', age: -3600, stations: [
			{ mac: 'a6:83:e7:2c:91:0f', ssid: 'Home-5G', band: '5g', signal: -58 }
		] }] });
	assert.ok(futureAge && futureAge.stations['a6:83:e7:2c:91:0f'],
		'future-dated report kept with clamped age');
	/* DPI honesty: empty apps without a read connection list is
	 * no-source (null), not "DPI 0 apps" */
	assert.equal(internals.normalizeOpenClash(
		{ present: true, available: false, error: 'unreachable', apps: [] }).apps,
		null, 'unreachable controller: apps null, not zero');
	const zeroApps = internals.normalizeOpenClash(
		{ present: true, available: true, connections_available: true, apps: [] }).apps;
	assert.ok(Array.isArray(zeroApps) && zeroApps.length === 0,
		'connection list read and empty: honest zero');
});

test('live traffic tabs are WAN/LAN only and the legend carries the chart peak', () => {
	const source = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(source, /\[\['wan', 'WAN'\], \['lan', 'LAN'\]\]/,
		'traffic tabs must be WAN and LAN only');
	assert.doesNotMatch(source, /'clash', 'OpenClash'/,
		'no OpenClash traffic tab');
	assert.match(source, /pd-legend-peak/, 'upload legend has a peak annotation');
	assert.match(source, /pd-legend-peak/, 'peak legend item present');
});

test('overview keeps only the stock detailed status; no old panel mounts there', () => {
	const source = read('htdocs/luci-static/resources/menu-prism.js');
	assert.doesNotMatch(source, /this\.mountDashboard\(/,
		'menu-prism must not mount the old dashboard panel on any page');
	assert.match(source, /status\/prism-dashboard/,
		'default home / logo target the Prism dashboard page');
	const settings = read('htdocs/luci-static/resources/prism/settings.js');
	assert.doesNotMatch(settings, /dashboardSection|Customize on Overview/,
		'settings no longer offers the removed overview panel layout');
});

test('dashboard.js loads no CDN or external resources; only the NAT link and weather APIs are external', () => {
	const source = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(source, /PrismDashboard/, 'dashboard.js must expose window.PrismDashboard');
	assert.match(source, /mount/, 'dashboard.js must provide mount(el, provider)');

	/* the NAT button links out to a real test instead of faking a result,
	   and opens in a new window */
	assert.ok(source.includes(NAT_TEST_URL), 'NAT button must link to ' + NAT_TEST_URL);
	assert.match(source, /target\s*[:=]\s*['"]_blank['"]|window\.open\([^)]*['"]_blank['"]/,
		'NAT test link must open in a new window');

	/* that href plus the weather module's data APIs (Open-Meteo
	   forecast / air-quality / geocoding and the on-demand IP lookup;
	   JSON fetches, never loaded resources) are the sole external
	   URLs allowed; everything else must be same-origin theme code */
	let withoutAllowed = source.split(NAT_TEST_URL).join('')
		.split('http://www.w3.org/2000/svg').join('');
	for (const api of ['https://api.open-meteo.com/v1/forecast',
		'https://air-quality-api.open-meteo.com/v1/air-quality',
		'https://geocoding-api.open-meteo.com/v1/search',
		'https://api.vore.top/api/IPdata']) {
		assert.ok(source.includes(api), 'weather API present: ' + api);
		withoutAllowed = withoutAllowed.split(api).join('');
	}
	assert.doesNotMatch(withoutAllowed, /https?:\/\//,
		'no http(s) URLs besides the NAT link and weather APIs');
	assert.doesNotMatch(source, /unpkg|jsdelivr|cdnjs|\bcdn\./i, 'no CDN hosts');
	assert.doesNotMatch(source, /<(?:script|link|img|iframe)[^>]+(?:src|href)\s*=\s*['"]https?:\/\//i,
		'no external script/style/image/frame resources');
	assert.doesNotMatch(source, /@import\s+(?:url\()?['"]?https?:/i, 'no external @import');
	assert.doesNotMatch(source, /\bimport\s*\(\s*['"]https?:/i, 'no external dynamic import');
	assert.doesNotMatch(source, /\bfetch\s*\(\s*['"]https?:/i, 'no external fetch');
});

test('dashboard.js carries no fabricated NAT-type copy; DPI is honest about its source', () => {
	const source = read('htdocs/luci-static/prism/dashboard.js');
	/* a "检测 NAT 类型" button linking to the external test above is fine;
	   claiming a cone/symmetric result is not. The DPI card is allowed
	   only with its honest source labelling: OpenClash host aggregates,
	   inferred categories, and an explicit no-source state. */
	assert.doesNotMatch(source, /锥形|对称型|对称\s*NAT|full[-\s]?cone|restricted\s+cone|symmetric\s+nat/i,
		'no fabricated NAT type results');
	assert.match(source, /Recognised applications only, aggregated by host from OpenClash connections/,
		'DPI card names its real data source');
	assert.match(source, /No application traffic source/,
		'DPI card has an explicit no-source state');
	assert.doesNotMatch(source, /深度包检测|app(?:lication)?\s+identification/i,
		'no deep-packet-inspection claims');
});

test('styles/20 dashboard big cards have no hover animation (weather included)', () => {
	const files = fs.readdirSync('styles').filter((f) => /^20-.*\.css$/.test(f));
	assert.ok(files.length >= 1, 'styles/20-*.css must exist');
	const css = files.map((f) => read('styles/' + f)).join('\n');
	assert.ok(css.trim().length > 0, 'styles/20-*.css must not be empty');

	const rules = [];
	for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g))
		rules.push({ selector: m[1].trim(), body: m[2] });
	assert.ok(rules.length > 0, 'styles/20-*.css must contain rules');

	/* big cards must not lift/scale/animate on hover; small controls
	   (buttons, links, tabs, rows…) may keep their own hover feedback */
	const smallControl = /btn|button|link|tab|chip|nav|menu|item|row|toggle|switch|pd-hover|pd-node|pd-leaf|pd-tile|pd-port|pd-client|pd-city-preset|pd-weather-now-loc|pd-weather-now(?![-\w])|pd-weather-stat|pd-weather-day-card|pd-alm-|pd-hol-/i;
	for (const { selector, body } of rules) {
		if (!selector.includes(':hover') || smallControl.test(selector))
			continue;
		assert.doesNotMatch(body, /\b(?:transform|animation|transition|scale|translate|rotate)\s*:/,
			'hover rule must not animate: ' + selector);
	}
	/* nor may a card base rule arm a transform transition for hover */
	for (const { selector, body } of rules) {
		if (!/card/i.test(selector) || selector.includes(':hover') ||
			selector.includes('pd-weather-day-card') ||
			/pd-alm-|pd-hol-/.test(selector))
			continue;
		assert.doesNotMatch(body, /\btransition\s*:[^;]*(?:transform|scale|translate|\ball\b)/,
			'card rule must not transition transform: ' + selector);
	}
	/* weather: inner small blocks lift; big card + forecast sheet stay */
	assert.doesNotMatch(css, /\.pd-weather-card:hover/,
		'weather big card must not lift on hover');
	assert.match(css, /\.pd-weather-now:hover \{[^}]*translateY\(-2px\) scale\(1\.01\)/,
		'left current-conditions block keeps the hover lift');
	assert.doesNotMatch(css, /\.pd-weather-forecast:hover/,
		'forecast sheet must not lift on hover');
	for (const sel of ['pd-weather-stat', 'pd-weather-hour-item', 'pd-weather-day-card'])
		assert.match(css, new RegExp('\\.' + sel + ':hover[,\\s][^}]*translateY\\(-2px\\) scale\\(1\\.01\\)'),
			sel + ' keeps the hover lift');
	/* metric tiles must not change height between languages: equal
	   rows and single-line head/value/sub (the English wind value
	   used to wrap and stretch the whole weather card) */
	assert.match(css, /\.pd-weather-metrics \{[^}]*grid-auto-rows: 1fr/,
		'weather metric rows are equal height');
	for (const sel of ['pd-weather-stat-head', 'pd-weather-stat-val', 'pd-weather-stat-sub'])
		assert.match(css, new RegExp('\\.' + sel + ' \\{[^}]*white-space: nowrap'),
			sel + ' stays on one line in every language');
	const dash = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(dash, /var dirs = \[t\('N'\), t\('NE'\), t\('E'\), t\('SE'\),/,
		'English wind direction is the compass abbreviation, translations keep full names');
	assert.doesNotMatch(dash, /t\('Southeast wind'\)/,
		'full English wind name would wrap the metric tile');
});

test('preview/dashboard.html mounts the dashboard with clearly-labelled mock data', () => {
	const html = read('preview/dashboard.html');
	assert.match(html, /\.\.\/htdocs\/luci-static\/prism\/prism\.css/, 'preview must use the theme stylesheet');
	assert.match(html, /\.\.\/htdocs\/luci-static\/prism\/dashboard\.js/, 'preview must load dashboard.js');
	assert.match(html, /模拟数据/, 'preview must label its data as simulated');
	assert.match(html, /mock/i, 'preview must use a mock provider');
	assert.match(html, /PrismDashboard\.mount\(/, 'preview must mount via window.PrismDashboard.mount(el, provider)');
	assert.match(html, /data-darkmode/, 'preview theme toggle must flip the theme dark-mode attribute');
	assert.doesNotMatch(html, /https?:\/\//, 'preview must not reference external resources');
});

test('DPI hosts aggregate into named apps with icons, never bare domains', () => {
	const vm = require('node:vm');
	const sandbox = { window: {}, document: {} };
	vm.runInNewContext(read('htdocs/luci-static/prism/dashboard.js'), sandbox);
	const internals = sandbox.window.PrismDashboard._internals;
	const apps = internals.normalizeApps([
		{ host: 'www.youtube.com', down: 100, up: 10, connections: 5, clients: 2 },
		{ host: 'rr1---sn.googlevideo.com', down: 50, up: 5, connections: 3, clients: 3 },
		{ host: 'weixin.qq.com', down: 20, up: 20, connections: 9, clients: 4 },
		{ host: 'servicewechat.com', down: 5, up: 5, connections: 2, clients: 4 },
		{ host: 'api.github.com', down: 10, up: 10, connections: 2, clients: 1 },
		{ host: 'store.steampowered.com', down: 30, up: 1, connections: 1, clients: 1 },
		{ host: 'api.telegram.org', down: 8, up: 8, connections: 4, clients: 2 }
	]);
	assert.equal(apps.map((a) => a.name).join(','),
		'YouTube,\u5fae\u4fe1,Steam,GitHub,Telegram');
	const yt = apps[0];
	assert.equal(yt.down, 150, 'googlevideo folds into YouTube');
	assert.equal(yt.connections, 8);
	assert.equal(yt.hosts.length, 2);
	assert.ok(yt.bg && yt.mono, 'app carries a brand colour + monogram icon');
	/* DPI apps carry real brand glyphs (APP_DATA in brands.js), with
	   the monogram only as fallback for apps without a glyph */
	const brandsJs = fs.readFileSync('htdocs/luci-static/prism/brands.js', 'utf8');
	for (const key of ['steam', 'github', 'telegram', 'youtube', 'wechat'])
		assert.match(brandsJs, new RegExp('"' + key + '":\\{"p":"M'),
			key + ' has a real glyph path in APP_DATA');
	/* glyph paths are the full upstream paths, never precision-
	   trimmed: compact path data packs numbers like ".125.004"
	   with no separator, and a regex rounding pass reads that as
	   one number, amputating Steam/GitHub/WeChat/Telegram */
	const appData = JSON.parse(brandsJs.match(/C\.APP_DATA = (\{.*\});/)[1]);
	assert.ok(appData.steam.p.includes('.125.004.188.006'),
		'Steam glyph keeps its packed decimal coordinates intact');
	assert.ok(appData.wechat.p.includes('.969.44.969.982'),
		'WeChat glyph keeps its packed decimal coordinates intact');
	assert.ok(appData.github.p.length > 700 && appData.telegram.p.length > 600 &&
		appData.steam.p.length > 900 && appData.wechat.p.length > 1200,
		'glyph paths are full-length, not trimmed fragments');
	assert.doesNotMatch(read('scripts/gen-brands.py'), /round_path/,
		'gen-brands must not precision-trim glyph paths');
	assert.match(read('htdocs/luci-static/prism/dashboard.js'), /appGlyphPath/, 'dashboard renders DPI glyphs');
	assert.match(read('htdocs/luci-static/prism/dashboard.js'), /pd-app-logo/, 'DPI glyph svg class');
	assert.equal(apps.find((a) => a.key === 'wechat').hosts.length, 2);
	const source = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(source, /pd-app-brand/, 'app tiles render the brand icon');
	assert.doesNotMatch(source, /'pd-app-name', text: a\.host/,
		'app tile title is the app name, not the bare domain');
});

test('DPI: only recognised apps, system/CDN/IP noise filtered, glyphs official', () => {
	const vm = require('node:vm');
	const sandbox = { window: {}, document: {} };
	vm.runInNewContext(read('htdocs/luci-static/prism/dashboard.js'), sandbox);
	const internals = sandbox.window.PrismDashboard._internals;
	const apps = internals.normalizeApps([
		{ host: 'www.google.com', down: 100, up: 1, connections: 1, clients: 1 },
		{ host: 'www.google.com.hk', down: 50, up: 1, connections: 1, clients: 1 },
		{ host: 'www.google.cn', down: 40, up: 1, connections: 1, clients: 1 },
		{ host: 'googleads.g.doubleclick.net', down: 30, up: 1, connections: 1, clients: 1 },
		{ host: 'www.googletagmanager.com', down: 20, up: 1, connections: 1, clients: 1 },
		{ host: 'ctldl.windowsupdate.com', down: 90, up: 1, connections: 1, clients: 1 },
		{ host: 'settings-win.data.microsoft.com', down: 10, up: 1, connections: 1, clients: 1 },
		{ host: 'blob.core.windows.net', down: 5, up: 1, connections: 1, clients: 1 },
		{ host: 'outlook.office.com', down: 60, up: 1, connections: 1, clients: 1 },
		{ host: 'onedrive.live.com', down: 40, up: 1, connections: 1, clients: 1 },
		{ host: 'msedge.b.tlu.dl.delivery.mp.microsoft.com', down: 99, up: 1, connections: 1, clients: 1 },
		{ host: 'assets.msedge.net', down: 98, up: 1, connections: 1, clients: 1 },
		{ host: 'r3---sn-abc.gvt2.com', down: 97, up: 1, connections: 1, clients: 1 },
		{ host: '203.0.113.9', down: 96, up: 1, connections: 1, clients: 1 },
		{ host: 'a123.akamaihd.net', down: 95, up: 1, connections: 1, clients: 1 },
		{ host: 'd123.cloudfront.net', down: 94, up: 1, connections: 1, clients: 1 },
		{ host: 'ocsp.apple.com', down: 93, up: 1, connections: 1, clients: 1 },
		{ host: 'www.telustvplus.com', down: 80, up: 1, connections: 1, clients: 1 },
		{ host: 'gateway.icloud.com', down: 70, up: 1, connections: 1, clients: 1 },
		{ host: 'music.apple.com', down: 60, up: 1, connections: 1, clients: 1 },
		{ host: 'api.snapchat.com', down: 3, up: 1, connections: 1, clients: 1 },
		{ host: 'cdn.someunknownbrand.example.com', down: 2, up: 1, connections: 1, clients: 1 }
	]);
	const byKey = Object.fromEntries(apps.map((a) => [a.key, a]));
	assert.equal(apps.filter((a) => a.name === 'Google').length, 1,
		'no duplicate Google tile');
	assert.equal(byKey.google.hosts.length, 3,
		'google.com/.com.hk/.cn merge; DoubleClick/Tag Manager filtered as ads');
	assert.equal(byKey.microsoft.name, 'Microsoft 365');
	assert.equal(byKey.microsoft.hosts.length, 2,
		'Office/OneDrive merge; Windows Update/system hosts filtered');
	assert.equal(byKey.telustvplus.name, 'Telus TV+');
	assert.equal(byKey.telustvplus.bg, '#4b286d', 'Telus purple, not grey');
	assert.equal(byKey.applemusic.name, 'Apple Music',
		'music.apple.com is not swallowed by the Apple rule');
	assert.equal(byKey.snapchat.fg, '#000000',
		'light brand background carries a dark glyph colour');
	assert.ok(!apps.some((a) => a.key.startsWith('host:') || a.key === 'ip-only'),
		'unknown and IP-only hosts never become app tiles');
	assert.deepEqual(Object.keys(byKey).sort(),
		['apple', 'applemusic', 'google', 'microsoft', 'snapchat', 'telustvplus'],
		'only recognised applications remain (Msedge/Gvt2/Windows system/CDN/IP filtered)');
	/* official glyphs: Font Awesome brands for the ones Simple Icons
	   dropped, Simple Icons for the rest; shared device-brand keys
	   reuse BRAND_DATA instead of duplicating the path */
	const brandsJs = read('htdocs/luci-static/prism/brands.js');
	for (const key of ['microsoft', 'xbox', 'slack', 'amazon', 'linkedin',
		'skype', 'linode', 'akamai', 'weibo', 'xiaohongshu', 'kuaishou',
		'roblox', 'mihoyo', 'alipay', 'taobao', 'samsung' in byKey ? 'samsung' : 'notion'])
		assert.match(brandsJs, new RegExp('"' + key + '":\\{"p":"M'),
			key + ' has a real glyph path');
	assert.match(brandsJs, /"microsoft":\{"p":"M[^"]+","v":"0 0 448 512"\}/,
		'Microsoft glyph carries its Font Awesome viewBox');
	assert.doesNotMatch(brandsJs, /"google":\{"p":"M/,
		'Google glyph is not duplicated in APP_DATA (BRAND_DATA reuse)');
	const source = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(source, /BRAND_DATA\.brands/,
		'app glyph falls back to the device-brand glyph table');
	assert.match(source, /viewBox: g\.v \|\| '0 0 24 24'/,
		'FA glyphs render with their own viewBox');
});

test('USB ports are numbered USB-1..N, companions folded, empty shown', () => {
	const vm = require('node:vm');
	const sandbox = { window: {}, document: {} };
	vm.runInNewContext(read('htdocs/luci-static/prism/dashboard.js'), sandbox);
	const internals = sandbox.window.PrismDashboard._internals;
	const devices = internals.normalizeUsb([
		{ path: '2-1', product: 'USB LAN', idVendor: '0bda', idProduct: '8153', speed: '5000', netDev: 'eth4' },
		{ path: '1-3', product: 'Keyboard', idVendor: '046d', idProduct: 'c31c', speed: '12' },
		{ path: '1-5', product: 'Bluetooth', idVendor: '8087', idProduct: '0026', speed: '12' }
	]);
	const info = internals.normalizeUsbPorts([
		{ bus: 2, port: 1, speed: '5000', removable: 'removable', connectType: 'hotplug' },
		{ bus: 2, port: 2, speed: '5000', removable: 'removable', connectType: 'hotplug' },
		{ bus: 1, port: 1, speed: '480', removable: 'removable', companionBus: 2, companionPort: 1 },
		{ bus: 1, port: 2, speed: '480', removable: 'removable', companionBus: 2, companionPort: 2 },
		{ bus: 1, port: 3, speed: '480', removable: 'removable', connectType: 'hotplug' },
		{ bus: 1, port: 4, speed: '480', removable: 'removable', connectType: 'hotplug' },
		{ bus: 1, port: 5, speed: '480', removable: 'fixed', connectType: 'hardwired' }
	], devices);
	assert.equal(info.tiles.map((t) => t.label + ':' + t.connected).join(','),
		'USB-1:true,USB-2:false,USB-3:true,USB-4:false',
		'one tile per physical socket, USB2 companions folded into USB3');
	assert.equal(info.tiles[0].devices[0].name, 'USB LAN');
	assert.equal(info.tiles[2].devices[0].name, 'Keyboard');
	assert.equal(info.unassigned.map((d) => d.name).join(','), 'Bluetooth',
		'fixed internal devices stay plain rows, not port tiles');
	const view = read('htdocs/luci-static/resources/view/prism/dashboard.js');
	assert.match(view, /usbPorts/, 'view enumerates physical USB ports');
	assert.match(view, /connect_type/, 'view reads the hotplug flag');
	/* real sysfs: root-hub interface is 1-0:1.0 / 2-0:1.0 holding
	 * usb1-port1..12 / usb2-port1..4; usb1:1.0 does not exist */
	assert.match(view, /bus \+ '-0:1\.0'/,
		'ports enumerated under the <bus>-0:1.0 hub interface');
	assert.doesNotMatch(view, /base \+ ':1\.0'/,
		'no usbN:1.0 path (does not exist on real hardware)');
	/* screenshot shape: 10 Gbps xHCI hub sockets label plain
	 * USB-1..USB-4, connected tiles carry device identity fields */
	const shot = internals.normalizeUsbPorts([
		{ bus: 2, port: 1, speed: '10000', removable: 'removable', connectType: 'hotplug' },
		{ bus: 2, port: 2, speed: '10000', removable: 'removable', connectType: 'hotplug' },
		{ bus: 1, port: 1, speed: '480', removable: 'removable', companionBus: 2, companionPort: 1 },
		{ bus: 1, port: 2, speed: '480', removable: 'removable', companionBus: 2, companionPort: 2 },
		{ bus: 1, port: 3, speed: '480', removable: 'removable', connectType: 'hotplug' },
		{ bus: 1, port: 4, speed: '480', removable: 'removable', connectType: 'hotplug' }
	], internals.normalizeUsb([
		{ path: '2-1', product: 'USB 10/100/1000 LAN', manufacturer: 'Realtek', idVendor: '0bda', idProduct: '8153', speed: '5000', netDev: 'eth4' },
		{ path: '2-2', product: 'SanDisk Ultra', manufacturer: 'SanDisk', idVendor: '0781', idProduct: '5581', speed: '5000' }
	]));
	assert.equal(shot.tiles.map((t) => t.label + ':' + t.connected).join(','),
		'USB-1:true,USB-2:true,USB-3:false,USB-4:false',
		'one card per socket, faster sockets first, plain USB-N labels');
	assert.equal(shot.tiles[0].devices[0].manufacturer, 'Realtek');
	assert.equal(shot.tiles[0].devices[0].vid + ':' + shot.tiles[0].devices[0].pid, '0bda:8153');
	assert.equal(shot.tiles[0].devices[0].netDev, 'eth4');
	assert.equal(shot.tiles[1].devices[0].name, 'SanDisk Ultra');
	/* real N150 flags: usb1-port1..8 hotplug, 9..12 unknown,
	 * usb2-port1..4 hotplug; companions usb1-port1..4 fold into
	 * USB3, leaving 4x USB3-class + 4x USB2-class sockets */
	const realPorts = [];
	for (let i = 1; i <= 12; i++)
		realPorts.push({ bus: 1, port: i, speed: '480',
			removable: 'removable',
			connectType: i <= 8 ? 'hotplug' : 'unknown',
			companionBus: i <= 4 ? 2 : null,
			companionPort: i <= 4 ? i : null });
	for (let i = 1; i <= 4; i++)
		realPorts.push({ bus: 2, port: i, speed: '10000',
			removable: 'removable', connectType: 'hotplug',
			companionBus: 1, companionPort: i });
	const real = internals.normalizeUsbPorts(realPorts, []);
	assert.equal(real.tiles.map((t) => t.label).join(','),
		'USB-1,USB-2,USB-3,USB-4',
		'chassis wires 4 sockets: companion folding + empty cap = USB-1..USB-4, not 8/12');
	/* a device plugged into a later controller port is never
	 * hidden by the empty-tile cap */
	const plugged = internals.normalizeUsbPorts(realPorts,
		internals.normalizeUsb([
			{ path: '2-3', product: 'Stick', idVendor: '0781', idProduct: '5581', speed: '5000' },
			{ path: '1-7', product: 'Keyboard', idVendor: '046d', idProduct: 'c31c', speed: '12' }
		]));
	assert.equal(plugged.tiles.map((t) => t.label + ':' + t.connected).join(','),
		'USB-1:false,USB-2:true,USB-3:false,USB-4:true',
		'connected sockets kept wherever plugged in, still 4 tiles');
	/* boards without ACPI/DT port info report unknown flags for
	 * every socket: empty ports must still show as tiles, only
	 * explicitly fixed/not-used ports are dropped */
	const unknown = internals.normalizeUsbPorts([
		{ bus: 2, port: 1, speed: '5000', removable: 'unknown', connectType: 'unknown' },
		{ bus: 1, port: 1, speed: '480', removable: 'unknown', connectType: 'unknown', companionBus: 2, companionPort: 1 },
		{ bus: 1, port: 2, speed: '480', removable: 'unknown', connectType: 'unknown' },
		{ bus: 1, port: 3, speed: '480', removable: 'fixed', connectType: 'not used' }
	], []);
	assert.equal(unknown.tiles.map((t) => t.label + ':' + t.connected).join(','),
		'USB-1:false,USB-2:false',
		'unknown-flag empty sockets shown, companion folded, not-used dropped');
	/* rpcd checks file ACLs against the symlink-resolved path, so
	 * /sys/bus/usb/devices/* alone never matches the real
	 * /sys/devices/pci…/usbN/<bus>-0:1.0/usbN-portM/… on x86 */
	const acl = JSON.parse(read('root/usr/share/rpcd/acl.d/luci-theme-prism.json'))['luci-theme-prism'];
	assert.deepEqual(acl.read.file['/sys/devices/*/usb[0-9]*/[0-9]*-0:1.0'], ['list']);
	assert.deepEqual(acl.read.file['/sys/devices/*/usb[0-9]*/[0-9]*-0:1.0/*'], ['list']);
	assert.deepEqual(acl.read.file['/sys/devices/*/usb[0-9]*/[0-9]*-0:1.0/*/removable'], ['read']);
	assert.deepEqual(acl.read.file['/sys/devices/*/usb[0-9]*/[0-9]*-0:1.0/*/connect_type'], ['read']);
	assert.deepEqual(acl.read.file['/sys/devices/*/usb[0-9]*/speed'], ['read']);
	assert.deepEqual(acl.read.file['/sys/devices/*/[0-9]*-*/product'], ['read']);
});

test('traffic peak matches upload/download style, no y-axis peak label', () => {
	const source = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(source, /pd-legend-dot pd-peak-dot/,
		'peak carries a blue block marker like upload/download');
	assert.match(source, /pd-legend-value pd-peak-value/,
		'peak value uses the legend value style');
	assert.doesNotMatch(source, /chartMax|pd-chart-max/,
		'no right-side y-axis peak scale on WAN/LAN charts');
	const css = read('styles/20-prism-dashboard.css');
	assert.match(css, /\.pd-peak-dot \{ background: var\(--cb-blue/,
		'peak marker is blue');
	assert.doesNotMatch(css, /pd-chart-max/);
});

test('module switches/order: shared panel drawer, no settings-page entry', () => {
	const dash = read('htdocs/luci-static/prism/dashboard.js');
	assert.doesNotMatch(dash, /pd-customize|customizeBtn|customizePanel/,
		'no customize panel inline on the dashboard page');
	assert.match(dash, /prism\.dashboard\.modules\.v1/,
		'dashboard still applies the saved module layout');
	/* gear entry in the toolbar opens the drawer, merged page included */
	assert.match(dash, /cb-panel-settings-btn/, 'dashboard toolbar panel settings button');
	assert.match(dash, /icon\('gear', 'cb-panel-settings-ico'\)/, 'toolbar entry uses a gear icon');
	assert.doesNotMatch(dash, /cb-panel-settings-label|if \(merged\) return/,
		'gear only, and it mounts on the merged page too');
	assert.doesNotMatch(dash, /seg\.insertBefore\(btn/,
		'gear no longer sits inside the merged capsule');
	assert.match(dash, /toolbar\.insertBefore\(btn, github\)/,
		'standalone gear mounts after refresh, before GitHub');
	assert.match(read('styles/03-shell.css'),
		/\.cb-toolbar > #indicators \{ order: 4; \}[\s\S]{0,120}\.cb-toolbar > \.cb-panel-settings-btn \{ order: 5; \}[\s\S]{0,80}\.cb-toolbar > \.cb-github \{ order: 6; \}/,
		'toolbar order pins gear between refresh and GitHub');
	assert.doesNotMatch(read('styles/03-shell.css'), /\.cb-merged-seg \.cb-panel-settings-btn/,
		'no in-capsule gear variant remains');
	assert.match(dash, /btn\.addEventListener\('pointerdown', function \(e\) \{ e\.stopPropagation\(\); \}\)/,
		'pressing the gear never switches panes');
	assert.match(dash, /openPanelSettings\(btn, \{[\s\S]*?applyModuleLayout\(\)/,
		'drawer changes repaint the dashboard layout live');
	const settings = read('htdocs/luci-static/resources/prism/settings.js');
	assert.doesNotMatch(settings, /dashboardModulesSection|Customize panel|Prism panel settings/,
		'no panel settings entry on the theme settings page');
	assert.match(settings, /group\(tr\('Customize'\), \[apReportSection\(data\)\]\)/,
		'Customize group keeps only the AP reporting row');
	assert.doesNotMatch(settings, /simpleMenuSection|Customize simple menu/,
		'no simple-menu row in theme settings (pro menu only)');
	/* the drawer itself lives in prism.js (standalone toolbar entry) */
	const engine = read('htdocs/luci-static/prism/prism.js');
	assert.match(engine, /C\.openPanelSettings = function/, 'shared drawer opener');
	assert.match(engine, /cb-dashmod-row/, 'module rows render in the drawer');
	assert.match(engine, /'cb-sheet cb-dashmod-sheet'/, 'drawer reuses the glass sheet');
	assert.match(engine, /cb-drag-handle cb-dashmod-handle/, 'module rows have a left drag handle');
	assert.match(engine, /startSortableDrag\(\{/, 'handle drags via the shared sortable engine');
	assert.match(engine, /rowEl\.addEventListener\('pointerdown'/,
		'whole row picks up, not just the handle');
	assert.match(engine, /setTimeout\(activate, 350\)/,
		'long-press anywhere on the row starts the drag');
	assert.match(engine, /closest\('\.cbi-checkbox, input, \.cb-dashmod-expand'\)/,
		'switch keeps its own tap, excluded from row drag');
	assert.match(engine, /cb-drag-ghost-lifted/, 'ghost lifts with scale + shadow ramp');
	assert.match(engine, /getAnimations\(\)\.forEach\(\(a\) => a\.cancel\(\)\)/,
		'sibling FLIP cancels in-flight animations before measuring');
	assert.match(engine, /settleX/, 'ghost settles into its slot on drop');
	assert.match(engine, /removeAttribute\(attr\)/, 'ghost strips row identity attributes');
	assert.match(engine, /suppressNextClick\(viaEscape\)/,
		'drag click is suppressed at pointer-up, not after the settle animation');
	assert.match(engine, /armExpiry = \(\) => setTimeout\(cleanup, 50\)/,
		'click suppressor expires quickly so it cannot eat the next genuine click');
	assert.doesNotMatch(engine, /cb-dashmod-move/, 'no up/down arrow buttons in the drawer');
	assert.match(engine, /cb-sheet-scrim/, 'drawer has a scrim');
	const css = read('styles/20-prism-dashboard.css');
	assert.doesNotMatch(css, /pd-customize/, 'customize panel styles removed');
	assert.match(read('styles/03-shell.css'), /\.cb-panel-settings-btn/,
		'toolbar entry button styles present');
	assert.match(read('styles/03-shell.css'),
		/\.cb-panel-settings-btn \.cb-panel-settings-ico \{[^}]*color: var\(--cb-text\);/,
		'gear is black in light mode, white in dark (no accent colour)');
	assert.match(read('styles/20-prism-dashboard.css'),
		/@media \(max-width: 920px\) \{\s*\.pd-port-grid, \.pd-usb-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/,
		'portrait tablets get two-across port/USB cards, not squeezed four');
	/* USB socket label never truncates: narrow tiles drop the
	 * status pill (it repeats the line below), not USB-1 */
	assert.match(css, /\.pd-usb-port \{ container-type: inline-size; \}/,
		'USB tile is a size container');
	assert.match(css, /\.pd-usb-port \.pd-port-name \{ flex: none; \}/,
		'USB socket label keeps its full width');
	assert.match(css,
		/@container \(max-width: 224px\) \{\s*\.pd-usb-port \.pd-badge \{ display: none; \}/,
		'narrow USB tiles hide the redundant status pill');
	assert.match(read('styles/17-update-page.css'), /\.cb-dashmod-list/,
		'drawer module list styles present');
	assert.match(read('styles/17-update-page.css'),
		/\.cb-dashmod-row \.cbi-checkbox > input\[type="checkbox"\]:checked \{ background: var\(--cb-green\); \}/,
		'drawer module switches are green when on');
	/* one switch spec everywhere: LuCI flags / drawer (06-forms) and
	 * the client block switch (20-prism-dashboard) share the 46x26
	 * pill track, 20px round knob and solid grey off fill; only the
	 * on colour differs by meaning (green drawer, red blocked) */
	const formsCss = read('styles/06-forms.css');
	assert.match(formsCss,
		/\.cbi-checkbox > input\[type="checkbox"\] \{[^}]*width: 46px;[^}]*height: 26px;[^}]*border-radius: 999px;[^}]*background: #c3cad6;/,
		'flag switch track matches the shared 46x26 pill spec');
	assert.match(formsCss,
		/\.cbi-checkbox > input\[type="checkbox"\]::after \{[^}]*top: 3px;[^}]*left: 3px;[^}]*width: 20px;[^}]*height: 20px;[^}]*border-radius: 50%;/,
		'flag switch knob is the shared 20px round knob');
	assert.match(formsCss,
		/\.cbi-checkbox > input\[type="checkbox"\]:checked::after \{ transform: translateX\(20px\); \}/,
		'flag switch knob travel matches the shared spec');
	assert.match(css,
		/\.pd-switch-track \{[^}]*width: 46px;[^}]*height: 26px;[^}]*border-radius: 999px;[^}]*background: #c3cad6;/,
		'block switch track matches the shared 46x26 pill spec');
	assert.match(css,
		/\.pd-switch-knob \{[^}]*width: 20px;[^}]*height: 20px;[^}]*border-radius: 50%;/,
		'block switch knob is the shared 20px round knob');
	/* second level: System resources expands in the drawer, its
	 * rings / memory bar / kv rows switch + drag like modules */
	for (const key of ['cpu-ring', 'mem-ring', 'disk-ring', 'mem-bar',
		'load', 'uptime', 'swap', 'connections', 'temperature'])
		assert.ok(engine.includes("'" + key + "'"), 'sub-item defined: ' + key);
	assert.match(engine, /subitems: subitems/, 'panel layout exposes sub-items');
	assert.match(engine, /normalizeItems\(key, items\)/,
		'saved layouts gain sub-items without losing module order');
	assert.match(engine, /cb-dashmod-sublist/, 'sub-items render as an indented second level');
	assert.match(engine, /cb-dashmod-expand/, 'module row carries an expand pill');
	assert.match(engine, /expanded = \{ resources: true \}/,
		'resources sub-items start expanded, ready to drag');
	assert.match(engine, /data-subitem/, 'sub-rows drag within their own list');
	assert.match(engine, /Keep at least one sub-item visible\./,
		'the last visible sub-item cannot be switched off');
	assert.match(dash, /applyResourceLayout\(\)/,
		'dashboard reorders resource blocks from the saved sub-items');
	assert.match(dash, /RES_ITEM_KEYS/, 'dashboard knows the sub-item keys');
	assert.match(dash, /syncModuleLayoutFromStorage\(\)/,
		'merged settings-pane edits repaint the dashboard on next paint');
	assert.match(read('styles/17-update-page.css'), /\.cb-dashmod-sublist/,
		'sub-item list styles present');
	assert.match(css, /\.pd-resources-body/, 'resource blocks stack with uniform gap');
});

test('app drawer icon is a node, not a stringified array', () => {
	const dash = read('htdocs/luci-static/prism/dashboard.js');
	/* appIconContent must return one node: the drawer passes it to
	 * setChildren directly, an array there rendered as
	 * "[object SVGSVGElement]" */
	assert.match(dash, /function appIconContent\(a\) \{[\s\S]*?return svg;\s*\}/);
	assert.doesNotMatch(dash, /return \[svg\];|return \[h\('b', \{ class: 'pd-app-mono'/);
	assert.match(dash, /setChildren\(drawerIcon, appIconContent\(a\)\)/);
	assert.match(dash, /\[appIconContent\(a\)\]/, 'card wraps the node in children');
});

test('client search focus shows one frame (the pill), no inner ring', () => {
	/* 06-forms.css gives every input height/padding/shadow and
	 * input:focus a 4px ring; the search input inside the pill
	 * must reset all of it or focusing draws a second inner
	 * frame overflowing the pill. */
	const css = read('styles/20-prism-dashboard.css');
	const base = /\.pd-search-input \{([^}]*)\}/.exec(css);
	assert.ok(base, 'search input rule present');
	for (const decl of [/box-shadow:\s*none/, /height:\s*auto/,
		/min-height:\s*0/, /padding:\s*0/, /border:\s*0/])
		assert.match(base[1], decl, 'search input resets ' + decl);
	assert.match(css,
		/\.pd-search \.pd-search-input:focus[^{]*\{[^}]*box-shadow:\s*none/,
		'focused search input has no inner ring');
	assert.match(css, /\.pd-search:focus-within \{[^}]*box-shadow:/,
		'focus ring lives on the pill');
	const dash = read('htdocs/luci-static/prism/dashboard.js');
	assert.match(dash, /placeholder: t\('Search'\), 'aria-label': t\('Search clients'\)/,
		'search pill shows only magnifier + Search');
	assert.match(base[1], /width:\s*44px/, 'short search pill, placeholder fully visible');
	assert.match(css, /\.pd-search:focus-within \.pd-search-input \{ width: 110px; \}/,
		'search pill expands on focus');
	assert.match(css, /@media \(min-width: 761px\) \{[\s\S]{0,200}\.pd-clients-card \.pd-card-head \{ flex-wrap: nowrap; \}/,
		'iPad client header stays on one row');
});

test('weather module sits above internet information with real-data honesty', () => {
	const dash = read('htdocs/luci-static/prism/dashboard.js');
	const heroAt = dash.indexOf("/* ----- hero ----- */");
	const weatherAt = dash.indexOf('weather & environment (above internet');
	const internetAt = dash.indexOf('/* ----- internet ----- */');
	assert.ok(heroAt >= 0 && weatherAt > heroAt && internetAt > weatherAt,
		'weather card is built between hero and internet information');
	assert.match(dash, /\['weather', t\('Weather'\)\],\s*\['almanac', t\('Solar terms & Chinese almanac'\)\],\s*\['holiday', t\('Public holidays & adjusted workdays'\)\],\s*\['internet'/,
		'default module order: weather, almanac, holiday, then internet');
	assert.match(dash, /calendarModules\.setWeatherTheme\(data\.icon\)/,
		'calendar modules follow the weather atmosphere');
	assert.ok(!/onclick=|onchange=|onkeydown=/.test(dash.slice(dash.indexOf('solar terms / Chinese almanac'), dash.indexOf('/* ----- internet ----- */'))),
		'calendar modules use delegated listeners, no inline handlers');
	assert.match(dash, /anchor = m\[0\] === 'almanac' \? 'weather'/,
		'saved layouts gain almanac/holiday right after weather');
	assert.match(dash, /art\.innerHTML = almTermMiniSvg\(term\)/,
		'all-year terms grid cells carry their own term scene');
	assert.match(dash, /replace\(\/almTermBg\\d\+\/g, 'almTermBg' \+ calSeq \+ suffix\)/,
		'mini scenes suffix gradient ids so 24 scenes cannot collide');
	assert.ok(!/calYmdStr\((term|next)\)/.test(dash),
		'term objects carry year, not y: jump dates must map it explicitly');
	assert.ok(!/今日吉时|pd-alm-lucky/.test(dash),
		'lucky-hours card removed at the user request, do not re-add');
	assert.match(dash, /二十八宿四象/,
		'yiji tab shows the mansion quadrant');
	assert.ok((dash.match(/Pengzu\\'s taboos/g) || []).length === 1 &&
		(dash.match(/Fetal deity today/g) || []).length === 1,
		'Pengzu and fetal deity stay only in the left column');
	assert.match(dash, /pd-cal-theme-dot/,
		'colour-scheme buttons are icon-only with a mode dot');
	assert.ok(!/ThemeBtn\.textContent = calThemeBtnText/.test(dash),
		'colour-scheme wording lives in title/aria, not button text');
	assert.match(dash, /shenzhen: \{ label: 'Shenzhen', lat: 22\.5431, lon: 114\.0579/,
		'default city is Shenzhen');
	assert.match(dash, /api\.open-meteo\.com\/v1\/forecast/,
		'real Open-Meteo forecast fetch');
	assert.match(dash, /air-quality-api\.open-meteo\.com/,
		'real air-quality fetch');
	assert.match(dash, /geocoding-api\.open-meteo\.com/,
		'manual city geocoding');
	assert.match(dash, /api\.vore\.top\/api\/IPdata/,
		'on-demand direct-IP location');
	assert.match(dash, /prism\.dashboard\.weather\.v1/,
		'manual city/unit/tab persist in this browser');
	assert.match(dash, /weatherMock/,
		'preview may inject labelled simulated weather');
	assert.match(dash, /Simulated preview data/,
		'simulated weather is labelled, never passed off as live');
	assert.match(dash, /Could not load weather/,
		'fetch failure is explicit, no fabricated fallback numbers');
	assert.match(dash, /openDrawer\('weather', 'weather'\)/,
		'city pill opens the weather drawer');
	assert.match(dash, /paintWeatherDrawer/,
		'weather drawer painter exists');
	const engine = read('htdocs/luci-static/prism/prism.js');
	assert.match(engine, /\['weather', t\('Weather'\)\]/,
		'shared panel module list includes weather');
	const css = read('styles/20-prism-dashboard.css');
	for (const sel of ['.pd-weather-body', '.pd-weather-now[data-weather-theme="rain"]',
		'.pd-hourly-trend-svg', '.pd-weather-daily', '.pd-fx-raindrop',
		'.pd-city-preset-btn'])
		assert.ok(css.includes(sel), 'weather style present: ' + sel);
	assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?pd-fx-raindrop/,
		'weather particles stop under reduced motion');
	/* Sunrise/sunset arc must actually paint: deep arc in a wide
	 * viewBox, solid strokes built as DOM nodes. A gradient
	 * url(#pdSolarGrad) paint broke when the card+drawer svgs
	 * duplicated the id / repaints removed it, leaving no curve. */
	assert.match(dash, /viewBox: '0 0 320 54'/, 'solar arc wide viewBox');
	assert.match(dash, /M 18 46 Q 160 -20 302 46/, 'solar arc rises clear');
	assert.ok(!dash.includes('pdSolarGrad'),
		'solar arc does not depend on a gradient id');
	/* Hourly temperature trend, same pitfall: no innerHTML-built svg
	 * and no fixed gradient ids — repaints duplicate/remove them and
	 * the url(#id) line/area paint can vanish. Gradients are DOM
	 * nodes with a per-instance counter suffix; the dot ring is a
	 * style stroke var(), not a presentation attribute. */
	assert.ok(!dash.includes('trend.innerHTML'),
		'hourly trend is not built via innerHTML');
	assert.ok(!/id="pdHourly(Line|Area)"/.test(dash),
		'no fixed hourly gradient id');
	assert.ok(!/url\(#pdHourly(Line|Area)\)/.test(dash),
		'no paint references a fixed hourly gradient id');
	assert.match(dash, /'pdHourlyLine-' \+ gradSeq/,
		'hourly line gradient id is per-instance');
	assert.match(dash, /'pdHourlyArea-' \+ gradSeq/,
		'hourly area gradient id is per-instance');
	assert.match(dash, /\+\+weatherGradSeq/,
		'hourly gradient ids use a counter suffix');
	assert.match(dash, /svgEl\('linearGradient'/,
		'hourly gradients are DOM nodes');
	assert.match(dash, /svgEl\('stop'/,
		'hourly gradient stops are DOM nodes');
	/* Dots are HTML, never SVG circles: preserveAspectRatio="none"
	 * stretches the 600x34 viewBox non-uniformly and squashed the
	 * circles into flat ellipses on the real device. The band is
	 * bottom-anchored above the temperature numbers so the line
	 * never crosses the digits. */
	assert.match(dash, /class: 'pd-hourly-dot'/,
		'hourly dots are HTML elements');
	assert.ok(!/svgEl\('circle', \{[^}]*cx: pt\.x/.test(dash),
		'no SVG circle dots in the stretched trend svg');
	assert.match(css, /\.pd-hourly-dot \{[^}]*border-radius: 50%/,
		'hourly dots are round');
	assert.match(css, /\.pd-hourly-trend \{[^}]*bottom: 69px/,
		'trend band anchored above the temperature numbers');
	assert.match(dash, /'#38bdf8'[\s\S]*?'#f59e0b'[\s\S]*?'#60a5fa'/,
		'hourly line keeps blue-orange-blue gradient');
	assert.match(css, /\.pd-hourly-dot\.is-now \{[^}]*background: #4f5bea/,
		'first hourly dot stays purple');
	assert.match(css, /\.pd-hourly-dot \{[^}]*background: #f59e0b/,
		'rest of the hourly dots stay orange');
	/* Holiday hero year/name inherits the global sans font like the
	 * rest of the module (serif year looked inconsistent). */
	assert.ok(!/\.pd-hol-next-name \{[^}]*font-family/.test(css),
		'holiday next name has no serif font override');
	assert.match(css, /\.pd-solar-svg \{[^}]*height: 54px/,
		'solar svg has room for the arc');
	/* Latest scenic design: full-bleed scene backgrounds with white
	 * text, breathing sun / clouds / mist / lightning / moon+meteor,
	 * metric-card dynamic backdrops, lunar 5-day cards, no hero icon
	 * block, 8 scene previews. */
	for (const sel of ['.pd-fx-sun-core', '.pd-fx-white-cloud',
		'.pd-fx-dark-cloud', '.pd-fx-mist-band', '.pd-fx-bolt-svg',
		'.pd-fx-moon-svg', '.pd-fx-meteor', '.pd-stat-radar-sweep',
		'.pd-stat-cloud', '.pd-stat-wind-svg', '.pd-stat-uv-orb',
		'.pd-weather-day-lunar'])
		assert.ok(css.includes(sel), 'scenic weather style present: ' + sel);
	assert.match(css, /data-weather-theme="sunny"\][^{]*\{[^}]*linear-gradient\(145deg, #0284c7 0%, #0ea5e9 52%, #38bdf8 100%\)/,
		'sunny scene is the reference sky-blue gradient');
	assert.match(css, /data-weather-theme="night"\][^{]*\{[^}]*linear-gradient\(145deg, #090d1e 0%, #111936 52%, #1a254d 100%\)/,
		'night scene is the reference dark-sky gradient');
	/* Scene-switch crossfade: the card is rebuilt per repaint, so
	 * background transitions never run and fx animations restart —
	 * sunny -> partly-cloudy flashed. The outgoing gradient+fx is
	 * kept as a fading layer and the fx node is reused while the
	 * theme is unchanged. */
	assert.match(css, /\.pd-weather-scene-fade \{[^}]*animation: pd-weather-scene-out/,
		'outgoing scene crossfades');
	assert.match(css,
		/\.pd-weather-scene-fade\[data-weather-theme="partly-cloudy"\]/,
		'fade layer carries the previous theme gradient');
	assert.match(dash, /nowCache.theme !== data.icon/,
		'fx node reused while theme unchanged');
	assert.match(dash, /pd-weather-scene-fade/,
		'outgoing fx kept as fade layer on theme switch');
	assert.ok(!css.includes('.pd-weather-hero-ico'),
		'hero icon block removed');
	assert.ok(!dash.includes('pd-weather-hero-ico'),
		'hero icon block not built');
	assert.match(dash, /pd-fx-sun-core/, 'breathing sun built');
	assert.match(dash, /pd-stat-radar-sweep/, 'AQI radar backdrop built');
	assert.match(dash, /weatherLunar/, 'lunar date computed');
	assert.match(dash, /zh-Hans-u-ca-chinese/, 'lunar via Intl chinese calendar');
	assert.match(dash, /'Lunar ' \|\| 'Leap '|\(leap \? 'Leap ' : 'Lunar '\)/,
		'non-Chinese UI gets numeric lunar label, no Chinese residue');
	assert.match(css, /\.pd-weather-day-date \{[^}]*font-size: 11\.5px; font-weight: 700/,
		'Gregorian date larger and bolder');
	assert.match(dash, /\['cloudy', '☁ '/, 'cloudy scene preview');
	assert.match(dash, /\['fog', '🌫 '/, 'fog scene preview');
	assert.match(dash, /weatherSolar\(data, scenic\)/,
		'solar arc uses scenic colours on dark scenes');
	/* Every forecast icon animates on one rhythm (night was fully
	 * static, rain/thunder/snow clouds never moved). */
	for (const cls of ['pd-wico-spin', 'pd-wico-rock', 'pd-wico-pulse',
		'pd-wico-float', 'pd-wico-fog', 'pd-wico-rain', 'pd-wico-snow',
		'pd-wico-bolt', 'pd-wico-sway', 'pd-wico-twinkle']) {
		assert.ok(dash.includes(cls), 'icon animation built: ' + cls);
		assert.ok(css.includes('.' + cls), 'icon animation styled: ' + cls);
	}
	assert.match(css, /\.pd-wico-float \{ animation: pd-ico-float 3\.6s/,
		'cloud drift on the shared 3.6s rhythm');
	assert.match(css, /pd-weather-scene-out \.9s/, 'scene crossfade is 0.9s, not a flash');
	assert.match(css, /\.pd-weather-fx-in \{ animation: pd-weather-fx-in \.9s/, 'incoming scene fades in');
	assert.match(css, /\.pd-weather-ico svg \{[^}]*animation: pd-ico-bob 3\.6s/, 'every forecast icon bobs on the shared rhythm');
	assert.match(dash, /weatherForecastCache/, 'forecast node cached so icon phase survives scene switches');
	assert.match(dash, /weatherMetricsCache/, 'metrics node cached so stat fx phase survives');
	assert.ok(!dash.includes('pd-weather-forecast pd-hover'),
		'forecast panel has no hover lift');
	assert.ok(!dash.includes('pd-weather-now pd-hover'),
		'current-conditions lift is CSS-only, not pd-hover');
	assert.match(css, /\.pd-weather-now:hover \{[^}]*translateY\(-2px\) scale\(1\.01\)/,
		'left current-conditions block lifts on hover');
	for (const sel of ['pd-weather-stat', 'pd-weather-hour-item', 'pd-weather-day-card'])
		assert.match(css, new RegExp('\\.' + sel + ':hover[,\\s][^}]*translateY\\(-2px\\) scale\\(1\\.01\\)'),
			sel + ' keeps the hover lift');
	assert.doesNotMatch(css, /\.pd-weather-forecast:hover/,
		'forecast sheet stays still on hover');
	assert.match(dash, /weatherBody\.setAttribute\('data-weather-theme', data\.icon\)/,
		'whole weather body carries the scene theme');
	for (const theme of ['sunny', 'partly-cloudy', 'cloudy', 'fog', 'rain', 'thunder', 'snow', 'night'])
		assert.ok(css.includes('.pd-weather-body[data-weather-theme="' + theme + '"]'),
			'saturated scene sheet defined for ' + theme);
	assert.match(css, /\.pd-weather-stat \{[\s\S]{0,300}linear-gradient\(145deg, var\(--pd-wx-tint\) 0%, var\(--pd-wx-mid\) var\(--pd-wx-mid-pos\), var\(--pd-wx-tint-2\) 100%\)/,
		'metric cards wear the same 145deg three-stop scene gradient');
	assert.match(css, /\.pd-weather-forecast \{[\s\S]{0,300}linear-gradient\(145deg, var\(--pd-wx-tint\) 0%, var\(--pd-wx-mid\) var\(--pd-wx-mid-pos\), var\(--pd-wx-tint-2\) 100%\)/,
		'forecast panel wears the same 145deg three-stop scene gradient');
	assert.match(css, /--pd-wx-chip/,
		'inner forecast chips sit glassy on the scene sheet');
	/* Hsia's reference palettes verbatim (--w-surface): every scene
	 * is a 145deg three-stop gradient shared by the left card, the
	 * scene-fade layer, the metric cards and the forecast panel
	 * (the latter two via the --pd-wx-* vars), with the reference
	 * stroke/pill alphas; default (no theme) is partly-cloudy. */
	const wxPalettes = {
		'sunny': ['#0284c7', '#0ea5e9', '52%', '#38bdf8',
			'rgba(255, 255, 255, .28)', 'rgba(255, 255, 255, .15)'],
		'partly-cloudy': ['#4393d9', '#64ade6', '52%', '#89c5f0',
			'rgba(255, 255, 255, .30)', 'rgba(255, 255, 255, .16)'],
		'cloudy': ['#475569', '#5b6b82', '54%', '#6e7f96',
			'rgba(255, 255, 255, .20)', 'rgba(255, 255, 255, .11)'],
		'fog': ['#52667a', '#6b8094', '52%', '#8599ad',
			'rgba(255, 255, 255, .22)', 'rgba(255, 255, 255, .12)'],
		'rain': ['#37475a', '#485a6f', '54%', '#596d83',
			'rgba(226, 232, 240, .24)', 'rgba(226, 232, 240, .11)'],
		'thunder': ['#1d2330', '#283040', '52%', '#343e52',
			'rgba(203, 213, 225, .24)', 'rgba(203, 213, 225, .10)'],
		'snow': ['#155e8a', '#1d7cb5', '52%', '#3898d4',
			'rgba(186, 230, 253, .30)', 'rgba(186, 230, 253, .14)'],
		'night': ['#090d1e', '#111936', '52%', '#1a254d',
			'rgba(129, 140, 248, .25)', 'rgba(129, 140, 248, .08)']
	};
	for (const [theme, [a, mid, pos, b, line, chip]] of
		Object.entries(wxPalettes)) {
		assert.ok(css.includes('.pd-weather-body[data-weather-theme="' +
			theme + '"] { --pd-wx-tint: ' + a + '; --pd-wx-mid: ' + mid +
			'; --pd-wx-mid-pos: ' + pos + '; --pd-wx-tint-2: ' + b +
			'; --pd-wx-line: ' + line + '; --pd-wx-chip: ' + chip + '; }'),
			theme + ' vars are the exact reference palette');
		assert.ok(css.includes('.pd-weather-now[data-weather-theme="' +
			theme + '"], .pd-weather-scene-fade[data-weather-theme="' +
			theme + '"] {\n\tcolor: #ffffff;\n\tbackground: ' +
			'linear-gradient(145deg, ' + a + ' 0%, ' + mid + ' ' + pos +
			', ' + b + ' 100%);'),
			theme + ' left card + scene-fade share the exact gradient');
	}
	assert.ok(css.includes('--pd-wx-tint: #4393d9;\n\t--pd-wx-mid: #64ade6;'),
		'default (no theme) vars are the partly-cloudy palette');
	assert.ok(css.includes('.pd-weather-now {\n\tposition: relative; ' +
		'overflow: hidden;\n\tdisplay: flex; flex-direction: column; ' +
		'justify-content: space-between;\n\tpadding: 16px 18px; ' +
		'border-radius: var(--cb-radius-md);\n\tcolor: #ffffff;\n\t' +
		'background: linear-gradient(145deg, #4393d9 0%, #64ade6 52%, ' +
		'#89c5f0 100%);'),
		'default left card is the partly-cloudy gradient');
	assert.match(css, /@property --pd-wx-mid \{ syntax: "<color>"/,
		'mid stop is a registered colour so it crossfades');
	assert.match(css, /@property --pd-wx-mid-pos \{ syntax: "<percentage>"/,
		'mid position is registered so it crossfades');
	assert.match(css, /transition: --pd-wx-tint \.9s ease, --pd-wx-mid \.9s ease, --pd-wx-mid-pos \.9s ease, --pd-wx-tint-2 \.9s ease/,
		'all gradient stops crossfade over 0.9s');
	for (const stale of ['#2f6fe4', '#6aa9f8', '#3730a3', '#5b54d6',
		'#1e1b4b', '#0369a1', '#030712'])
		assert.ok(!css.includes(stale),
			'invented saturated colour removed: ' + stale);
	assert.ok(!/--pd-wx-tint: rgba\([^)]*, \.1[0-9]\)/.test(css),
		'no pale 1x% alpha wash left in scene tints');
	assert.ok(!css.includes('var(--pd-wx-tint-2) 58%, var(--pd-sub)'),
		'stat/forecast gradient has no pale tail');
	assert.match(css, /\.pd-weather-body\[data-weather-theme\] \.pd-weather-stat-val \{ color: #ffffff; \}/,
		'metric values are white on the scene sheet');
	assert.match(css, /\.pd-weather-body\[data-weather-theme\] \.pd-weather-hour-temp,[\s\S]{0,200}color: #ffffff/,
		'forecast temps are white on the scene sheet');
	assert.ok(!dash.includes('netNote'),
		'internet card has no pppoe-wan/CGNAT subtitle in the top-right');
	/* DPI tiles are <button>s: without opting out of the global
	 * button rule (inline-flex, centred, shrink-to-fit) the whole
	 * head row centred itself and the icon drifted with rate width.
	 * Fixed grid columns pin every icon's left edge to the same x. */
	assert.match(css, /\.pd-app \{[^}]*display: block; width: 100%/,
		'DPI tile opts out of centred shrink-to-fit button layout');
	assert.match(css, /\.pd-app-head \{[^}]*display: grid;[^}]*grid-template-columns: 34px minmax\(0, 1fr\) 96px/,
		'DPI head has fixed icon/name/rates columns');
	assert.match(css, /\.pd-app-rates \{[^}]*width: 96px/,
		'DPI rates column fixed width');
	assert.ok(!dash.includes('whiteCloudGrad'),
		'cloud fill has no fixed gradient id');
	const preview = read('preview/dashboard.html');
	assert.match(preview, /weatherMock:/, 'preview injects simulated weather');
});
