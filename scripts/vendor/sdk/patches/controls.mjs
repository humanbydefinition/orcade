const SET_CONTROLS_KEYS = `        if (controls.keys !== undefined) {
            const keys = {};
            for (const [control, value] of Object.entries(controls.keys)) {
                if (Array.isArray(value))
                    keys[\`p1.\${control}\`] = value.filter((code) => typeof code === 'string' && code);
                else if (typeof value === 'string' && value)
                    keys[\`p1.\${control}\`] = value;
            }
            buildKeymap(keys);
        }`;

const applyHeldKey = (recomputeFn) => `        if (down)
            heldCodes.add(code);
        else
            heldCodes.delete(code);
        ${recomputeFn}();`;

/**
 * Multi-key keyboard controls: accept string arrays per action (for primary +
 * secondary bindings), treat explicit `controls.keys` as authoritative so
 * unbound actions do not fall back to defaults (and SNES drops unused P2 keys),
 * and track held physical codes so releasing one bound key keeps the action
 * pressed while a sibling key is still held.
 */
export function multiKeyControlsPatches(engine) {
	const file = `${engine}.core.js`;
	if (engine === 'mgba') {
		return [
			{
				description: 'track held keyboard codes',
				file,
				find: `    let codeToBit = new Map();`,
				replace: `    let codeToBit = new Map();\n    const heldCodes = new Set();`,
			},
			{
				description: 'add recomputeKeyMask and support multi-key arrays in buildKeymap',
				file,
				find: `    const buildKeymap = (map) => {
        codeToBit = new Map();
        for (const [action, code] of Object.entries(map)) {
            const dot = action.indexOf('.');
            if (!code)
                continue;
            // The handheld has one controller, so a "p1." prefix is accepted but
            // never required.
            const control = dot < 0 ? action : action.slice(dot + 1);
            const bit = KEY_BITS[control];
            if (bit !== undefined)
                codeToBit.set(code, bit);
        }
    };`,
				replace: `    const recomputeKeyMask = () => {
        let mask = 0;
        for (const code of heldCodes) {
            const bit = codeToBit.get(code);
            if (bit !== undefined)
                mask |= 1 << bit;
        }
        keyMask = mask;
        pushInput();
    };
    const buildKeymap = (map) => {
        codeToBit = new Map();
        for (const [action, entry] of Object.entries(map)) {
            const dot = action.indexOf('.');
            // The handheld has one controller, so a "p1." prefix is accepted but
            // never required.
            const control = dot < 0 ? action : action.slice(dot + 1);
            const bit = KEY_BITS[control];
            if (bit === undefined)
                continue;
            const codes = Array.isArray(entry) ? entry : entry ? [entry] : [];
            for (const code of codes) {
                if (typeof code === 'string' && code)
                    codeToBit.set(code, bit);
            }
        }
    };`,
			},
			{
				description: 'treat explicit controls.keys as authoritative',
				file,
				find: `        const keys = { ...DEFAULT_KEYMAP };
        for (const [control, code] of Object.entries(controls.keys ?? {})) {
            if (typeof code === 'string' && code)
                keys[\`p1.\${control}\`] = code;
        }
        buildKeymap(keys);`,
				replace: SET_CONTROLS_KEYS,
			},
			{
				description: 'clear held keyboard codes when controls change',
				file,
				find: `        keyMask = 0;\n        pushInput();`,
				replace: `        heldCodes.clear();\n        keyMask = 0;\n        pushInput();`,
			},
			{
				description: 'track held codes in applyKey',
				file,
				find: `        const flag = 1 << bit;
        keyMask = down ? keyMask | flag : keyMask & ~flag;
        pushInput();`,
				replace: applyHeldKey('recomputeKeyMask'),
			},
		];
	}
	return [
		{
			description: 'track held keyboard codes',
			file,
			find: `    let codeToControl = new Map();`,
			replace: `    let codeToControl = new Map();\n    const heldCodes = new Set();`,
		},
		{
			description: 'add recomputeKeyMasks and support multi-key arrays in buildKeymap',
			file,
			find: `    const buildKeymap = (map) => {
        codeToControl = new Map();
        for (const [action, code] of Object.entries(map)) {
            const dot = action.indexOf('.');
            if (dot < 0 || !code)
                continue;
            const pad = { p1: 0, p2: 1, p3: 2, p4: 3, p5: 4 }[action.slice(0, dot)];
            const bit = PAD_BITS[action.slice(dot + 1)];
            if (pad !== undefined && bit !== undefined)
                codeToControl.set(code, { pad, bit });
        }
    };`,
			replace: `    const recomputeKeyMasks = () => {
        keyMasks.fill(0);
        for (const code of heldCodes) {
            const ctl = codeToControl.get(code);
            if (ctl)
                keyMasks[ctl.pad] |= 1 << ctl.bit;
        }
        pushInputs();
    };
    const buildKeymap = (map) => {
        codeToControl = new Map();
        for (const [action, entry] of Object.entries(map)) {
            const dot = action.indexOf('.');
            if (dot < 0)
                continue;
            const pad = { p1: 0, p2: 1, p3: 2, p4: 3, p5: 4 }[action.slice(0, dot)];
            const bit = PAD_BITS[action.slice(dot + 1)];
            if (pad === undefined || bit === undefined)
                continue;
            const codes = Array.isArray(entry) ? entry : entry ? [entry] : [];
            for (const code of codes) {
                if (typeof code === 'string' && code)
                    codeToControl.set(code, { pad, bit });
            }
        }
    };`,
		},
		{
			description: 'treat explicit controls.keys as authoritative',
			file,
			find: `        const keys = { ...DEFAULT_KEYMAP };
        for (const [control, code] of Object.entries(controls.keys ?? {})) {
            if (typeof code !== 'string' || !code)
                continue;
            // A key player 1 takes is no longer player 2's.
            for (const [action, other] of Object.entries(keys))
                if (other === code)
                    delete keys[action];
            keys[\`p1.\${control}\`] = code;
        }
        buildKeymap(keys);`,
			replace: SET_CONTROLS_KEYS,
		},
		{
			description: 'clear held keyboard codes when controls change',
			file,
			find: `        keyMasks.fill(0);\n        pushInputs();`,
			replace: `        heldCodes.clear();\n        keyMasks.fill(0);\n        pushInputs();`,
		},
		{
			description: 'track held codes in applyKey',
			file,
			find: `        const bit = 1 << ctl.bit;
        keyMasks[ctl.pad] = down ? keyMasks[ctl.pad] | bit : keyMasks[ctl.pad] & ~bit;
        pushInputs();`,
			replace: applyHeldKey('recomputeKeyMasks'),
		},
	];
}
