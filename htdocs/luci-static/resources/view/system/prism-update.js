'use strict';
'require view';
'require prism.settings as settings';

/* Standalone route fallback: the settings logic lives in the shared
 * prism.settings resource module (see there for why it must not be a
 * view.* module); this view only forwards to it. */
return view.extend({
	load() {
		return settings.load();
	},
	render(data) {
		return settings.render(data);
	},
	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
