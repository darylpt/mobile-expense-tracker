// ============================================================
// Lavender Passbook theme script constants (no React imports)
//
// Kept framework-free so the Server Component root layout can import
// the pre-hydration script without pulling in client hooks.
// ============================================================

export const THEME_STORAGE_KEY = 'expense_tracker_theme_v1';
export const LIGHT_THEME_COLOR = '#f7f6fb';
export const TWILIGHT_THEME_COLOR = '#161522';

/**
 * Synchronous pre-hydration script injected in <head>. Defaults to light,
 * applies the `.dark` class / `data-theme` attribute, syncs
 * `style.colorScheme` for native controls, and aligns the theme-color meta
 * tag before first paint.
 */
export const THEME_INIT_SCRIPT = `(function(){var p='light';try{p=localStorage.getItem('${THEME_STORAGE_KEY}')||'light';}catch(e){}if(p!=='light'&&p!=='twilight'&&p!=='system'){p='light';}var d=false;try{d=p==='system'&&typeof window.matchMedia==='function'&&window.matchMedia('(prefers-color-scheme: dark)').matches;}catch(e){}var r=p==='twilight'||(p==='system'&&d);try{var e=document.documentElement;e.classList.toggle('dark',r);e.setAttribute('data-theme',r?'twilight':'light');e.style.colorScheme=r?'dark':'light';var c=r?'${TWILIGHT_THEME_COLOR}':'${LIGHT_THEME_COLOR}';var m=document.querySelectorAll('meta[name="theme-color"]');if(m.length){for(var i=0;i<m.length;i++){m[i].setAttribute('content',c);}}else if(document.head){var n=document.createElement('meta');n.setAttribute('name','theme-color');n.setAttribute('content',c);document.head.appendChild(n);}}catch(e){}})();`;
