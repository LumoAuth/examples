// node_modules/zod/v4/core/util.js
function getEnumValues(entries) {
	const numericValues = Object.values(entries).filter((v) => typeof v === "number");
	return Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
}
function joinValues(array, separator = "|") {
	return array.map((val) => stringifyPrimitive(val)).join(separator);
}
function jsonStringifyReplacer(_, value) {
	if (typeof value === "bigint") return value.toString();
	return value;
}
var Cached = class {
	constructor(getter) {
		this._getter = getter;
		this._value = void 0;
	}
	get value() {
		const getter = this._getter;
		if (getter !== void 0) {
			this._value = getter();
			this._getter = void 0;
		}
		return this._value;
	}
};
function cached(getter) {
	return new Cached(getter);
}
function nullish(input) {
	return input === null || input === void 0;
}
function cleanRegex(source) {
	const start = source.startsWith("^") ? 1 : 0;
	const end = source.endsWith("$") ? source.length - 1 : source.length;
	return source.slice(start, end);
}
function floatSafeRemainder(val, step) {
	const ratio = val / step;
	const roundedRatio = Math.round(ratio);
	const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(ratio), 1);
	if (Math.abs(ratio - roundedRatio) < tolerance) return 0;
	return ratio - roundedRatio;
}
var EVALUATING = /* @__PURE__*/ Symbol("evaluating");
function defineLazy(object, key, getter) {
	let value = void 0;
	Object.defineProperty(object, key, {
		get() {
			if (value === EVALUATING) return;
			if (value === void 0) {
				value = EVALUATING;
				value = getter();
			}
			return value;
		},
		set(v) {
			Object.defineProperty(object, key, { value: v });
		},
		configurable: true
	});
}
function assignProp(target, prop, value) {
	Object.defineProperty(target, prop, {
		value,
		writable: true,
		enumerable: true,
		configurable: true
	});
}
/**
* Whichever object a def's `shape` currently answers from: the one the caller passed until the first read, the frozen copy after it.
*
* Its keys and descriptors read without invoking anything, which is what lets a discriminated union check its discriminator, and the cycle walk read a shape, without resolving a getter that references the schema being constructed. A def that answers `shape` from an accessor of its own has none.
*/
function rawShape(def) {
	const desc = Object.getOwnPropertyDescriptor(def, "shape");
	return desc?.get ? desc.get.raw : desc?.value;
}
function sourceShape(schema) {
	return rawShape(schema._zod.def) ?? schema._zod.def.shape;
}
function deferProp(target, key, getter) {
	Object.defineProperty(target, key, {
		get() {
			const value = getter();
			assignProp(this, key, value);
			return value;
		},
		enumerable: true,
		configurable: true
	});
}
function putProp(target, key, value) {
	if (key in target) assignProp(target, key, value);
	else target[key] = value;
}
/**
* Copies `keys` of `source`'s shape onto `target`, each value passed through `wrap`.
*
* A key the source has resolved is copied through now, so the derived shape states it outright and nothing has to resolve it to learn what it holds. A key the source still defers stays deferred, and reads back through the source's own `shape`, so it resolves once and both shapes get that one schema.
*/
function mirrorShape(target, source, keys, wrap) {
	const raw = sourceShape(source);
	for (const key of keys) {
		const desc = Object.getOwnPropertyDescriptor(raw, key);
		if (!desc.enumerable) continue;
		if (desc.get) deferProp(target, key, () => {
			const value = source._zod.def.shape[key];
			return wrap ? wrap(value, key) : value;
		});
		else putProp(target, key, wrap ? wrap(desc.value, key) : desc.value);
	}
}
function mirrorProps(target, source) {
	for (const key of Reflect.ownKeys(source)) {
		const desc = Object.getOwnPropertyDescriptor(source, key);
		if (!desc.enumerable) continue;
		if (desc.get) deferProp(target, key, () => source[key]);
		else putProp(target, key, desc.value);
	}
}
function mergeDefs(...defs) {
	const mergedDescriptors = {};
	for (const def of defs) {
		const descriptors = Object.getOwnPropertyDescriptors(def);
		Object.assign(mergedDescriptors, descriptors);
	}
	return Object.defineProperties({}, mergedDescriptors);
}
function esc(str) {
	return JSON.stringify(str);
}
function slugify(input) {
	return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
var captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {};
function isObject$1(data) {
	return typeof data === "object" && data !== null && !Array.isArray(data);
}
var allowsEval = /* @__PURE__*/ cached(() => {
	if (globalConfig.jitless) return false;
	if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) return false;
	try {
		new Function("");
		return true;
	} catch (_) {
		return false;
	}
});
function isPlainObject(o) {
	if (isObject$1(o) === false) return false;
	const ctor = o.constructor;
	if (ctor === void 0) return true;
	if (typeof ctor !== "function") return true;
	const prot = ctor.prototype;
	if (isObject$1(prot) === false) return false;
	if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) return false;
	return true;
}
function shallowClone(o) {
	if (isPlainObject(o)) return { ...o };
	if (Array.isArray(o)) return [...o];
	if (o instanceof Map) return new Map(o);
	if (o instanceof Set) return new Set(o);
	return o;
}
var propertyKeyTypes = /* @__PURE__*/ new Set([
	"string",
	"number",
	"symbol"
]);
function escapeRegex(str) {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
	const cl = new inst._zod.constr(def ?? inst._zod.def);
	if (!def || params?.parent) cl._zod.parent = inst;
	return cl;
}
function normalizeParams(_params) {
	const params = _params;
	if (!params) return {};
	if (typeof params === "string") return { error: () => params };
	if (params?.message !== void 0) {
		if (params?.error !== void 0) throw new Error("Cannot specify both `message` and `error` params");
		params.error = params.message;
	}
	delete params.message;
	if (typeof params.error === "string") return {
		...params,
		error: () => params.error
	};
	return params;
}
function stringifyPrimitive(value) {
	if (typeof value === "bigint") return value.toString() + "n";
	if (typeof value === "string") return `"${value}"`;
	return `${value}`;
}
function optionalKeys(shape) {
	return Object.keys(shape).filter((k) => {
		return shape[k]._zod.optin !== void 0 && shape[k]._zod.optout === "optional";
	});
}
var NUMBER_FORMAT_RANGES = /*@__PURE__*/ (() => ({
	safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
	int32: [-2147483648, 2147483647],
	uint32: [0, 4294967295],
	float32: [-34028234663852886e22, 34028234663852886e22],
	float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
}))();
var BIGINT_FORMAT_RANGES = {
	int64: [/* @__PURE__*/ BigInt("-9223372036854775808"), /* @__PURE__*/ BigInt("9223372036854775807")],
	uint64: [/* @__PURE__*/ BigInt(0), /* @__PURE__*/ BigInt("18446744073709551615")]
};
function pick(schema, mask) {
	const currDef = schema._zod.def;
	const checks = currDef.checks;
	if (checks && checks.length > 0) throw new Error(".pick() cannot be used on object schemas containing refinements");
	const newShape = {};
	mirrorShape(newShape, schema, maskedKeys(schema, mask));
	return clone(schema, mergeDefs(currDef, {
		shape: newShape,
		checks: []
	}));
}
function maskedKeys(schema, mask) {
	const raw = sourceShape(schema);
	const keys = [];
	for (const key of Reflect.ownKeys(mask)) {
		if (!Object.getOwnPropertyDescriptor(raw, key)?.enumerable) throw new Error(`Unrecognized key: "${String(key)}"`);
		if (mask[key]) keys.push(key);
	}
	return keys;
}
function omit(schema, mask) {
	const currDef = schema._zod.def;
	const checks = currDef.checks;
	if (checks && checks.length > 0) throw new Error(".omit() cannot be used on object schemas containing refinements");
	const omitted = new Set(maskedKeys(schema, mask));
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)).filter((key) => !omitted.has(key)));
	return clone(schema, mergeDefs(currDef, {
		shape: newShape,
		checks: []
	}));
}
function extend(schema, shape) {
	if (!isPlainObject(shape)) throw new Error("Invalid input to extend: expected a plain object");
	const checks = schema._zod.def.checks;
	if (checks && checks.length > 0) {
		const existingShape = sourceShape(schema);
		for (const key of Reflect.ownKeys(shape)) if (Object.getOwnPropertyDescriptor(existingShape, key) !== void 0) throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
	}
	return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function extended(schema, shape) {
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)));
	mirrorProps(newShape, shape);
	return newShape;
}
function safeExtend(schema, shape) {
	if (!isPlainObject(shape)) throw new Error("Invalid input to safeExtend: expected a plain object");
	return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function merge(a, b) {
	if (!b?._zod?.def) throw new Error("Invalid input to merge: expected an object schema. To merge a plain shape, use `.extend()`.");
	if (a._zod.def.checks?.length) throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
	const newShape = {};
	mirrorShape(newShape, a, Reflect.ownKeys(sourceShape(a)));
	mirrorShape(newShape, b, Reflect.ownKeys(sourceShape(b)));
	return clone(a, mergeDefs(a._zod.def, {
		shape: newShape,
		get catchall() {
			return b._zod.def.catchall;
		},
		checks: b._zod.def.checks ?? []
	}));
}
function partial(Class, schema, mask, name = "partial") {
	const checks = schema._zod.def.checks;
	if (checks && checks.length > 0) throw new Error(`.${name}() cannot be used on object schemas containing refinements`);
	const selected = mask ? new Set(maskedKeys(schema, mask)) : void 0;
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), Class && ((value, key) => selected && !selected.has(key) ? value : new Class({
		type: "optional",
		innerType: value
	})));
	return clone(schema, mergeDefs(schema._zod.def, {
		shape: newShape,
		checks: []
	}));
}
function required(Class, schema, mask) {
	const selected = mask ? new Set(maskedKeys(schema, mask)) : void 0;
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), (value, key) => selected && !selected.has(key) ? value : new Class({
		type: "nonoptional",
		innerType: value
	}));
	return clone(schema, mergeDefs(schema._zod.def, { shape: newShape }));
}
function aborted(x, startIndex = 0) {
	if (x.aborted === true) return true;
	for (let i = startIndex; i < x.issues.length; i++) if (x.issues[i]?.continue !== true) return true;
	return false;
}
function explicitlyAborted(x, startIndex = 0) {
	if (x.aborted === true) return true;
	for (let i = startIndex; i < x.issues.length; i++) if (x.issues[i]?.continue === false) return true;
	return false;
}
function prefixIssues(path, issues) {
	return issues.map((iss) => {
		var _a;
		(_a = iss).path ?? (_a.path = []);
		iss.path.unshift(path);
		return iss;
	});
}
function unwrapMessage(message) {
	return typeof message === "string" ? message : message?.message;
}
/** The leading size checks of `defChecks` that set an upper bound, each paired with it. */
function sizeCaps(defChecks) {
	const caps = [];
	for (const ch of defChecks ?? []) {
		const d = ch._zod.def;
		if (!/_(length|size)$|_equals$/.test(d.check)) break;
		const max = d.maximum ?? d.length ?? d.size;
		if (max >= 0) caps.push([max, ch]);
	}
	return caps;
}
function attachSchema(issues, start, inst) {
	var _a;
	for (let i = start; i < issues.length; i++) (_a = issues[i]).schema ?? (_a.schema = inst);
}
function finalizeIssue(iss, ctx, config) {
	var _a;
	const traits = iss.inst?._zod?.traits;
	if (traits?.has("$ZodType")) {
		if (traits.has("$ZodCheck")) (_a = iss).schema ?? (_a.schema = iss.inst);
		else iss.schema = iss.inst;
	}
	const schemaError = iss.schema !== iss.inst ? iss.schema?._zod.def?.error : void 0;
	const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(schemaError?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config.customError?.(iss)) ?? unwrapMessage(config.localeError?.(iss)) ?? "Invalid input";
	const full = {};
	for (const k of Object.keys(iss)) {
		if (k === "inst" || k === "schema" || k === "continue" || k === "input" || k === "__proto__") continue;
		full[k] = iss[k];
	}
	full.path ?? (full.path = []);
	full.message = message;
	if (ctx?.reportInput) full.input = iss.input;
	return full;
}
var highSurrogate = /[\uD800-\uDBFF]/;
function codePointLength(str) {
	const units = str.length;
	if (!highSurrogate.test(str)) return units;
	let count = units;
	for (let i = 0; i < units - 1; i++) if ((str.charCodeAt(i) & 64512) === 55296 && (str.charCodeAt(i + 1) & 64512) === 56320) {
		count--;
		i++;
	}
	return count;
}
function getLengthableOrigin(input) {
	if (Array.isArray(input)) return "array";
	if (typeof input === "string") return "string";
	return "unknown";
}
function parsedType(data) {
	const t = typeof data;
	switch (t) {
		case "number": return Number.isNaN(data) ? "nan" : "number";
		case "object": {
			if (data === null) return "null";
			if (Array.isArray(data)) return "array";
			const obj = data;
			if (obj && Object.getPrototypeOf(obj) !== Object.prototype && "constructor" in obj && obj.constructor) return obj.constructor.name;
		}
	}
	return t;
}
function issue(...args) {
	const [iss, input, inst] = args;
	if (typeof iss === "string") return {
		message: iss,
		code: "custom",
		input,
		inst
	};
	return { ...iss };
}
/**
* Installs a trait's members on its prototype. Each value builds that member for the instance on first read; the built value shadows the accessor as an own property, so a detached `const { parse } = schema` keeps working.
*
* Call this from a `proto` initializer, which runs once per prototype — never per instance.
*/
function members(proto, table) {
	for (const key in table) {
		const desc = Object.getOwnPropertyDescriptor(table, key);
		if (desc.get) Object.defineProperty(proto, key, {
			...desc,
			enumerable: false
		});
		else defineBound(proto, key, desc.value);
	}
}
/** Shadows a prototype member with an own value, so a getter that builds from the instance runs once. */
function own(inst, key, value, enumerable = true) {
	Object.defineProperty(inst, key, {
		configurable: true,
		writable: true,
		enumerable,
		value
	});
	return value;
}
/** Like {@link own}, for a member that was never an own data property and has to stay out of `Object.keys`. */
function hide(inst, key, value) {
	return own(inst, key, value, false);
}
/** Adds members a table derives from the instance: each builds on first read and shadows as own data, and assignment shadows the same way, as when these were own properties. */
/* @__NO_SIDE_EFFECTS__ */
function derived(computes, table) {
	for (const key in computes) {
		const compute = computes[key];
		Object.defineProperty(table, key, {
			configurable: true,
			enumerable: true,
			get() {
				return own(this, key, compute(this));
			},
			set(value) {
				own(this, key, value);
			}
		});
	}
	return table;
}
function defineBound(proto, key, fn) {
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			return this == null ? fn : own(this, key, fn.bind(this));
		},
		set(value) {
			own(this, key, value);
		}
	});
}
/** Returns the prototype to install on, or `undefined` if this group is already installed on it. */
function claim(inst, sentinel) {
	const proto = Object.getPrototypeOf(inst);
	return sentinel in proto ? void 0 : proto;
}
var installing;
var broke = false;
var breaker = {
	configurable: true,
	get() {
		broke = true;
	}
};
/**
* Installs a lazily-derived internal on the `_zod` prototype of `inst`'s
* constructor, computed from the internals object itself and cached there on
* first read. One accessor per constructor rather than one per instance.
*/
function defineLazyInternal(inst, key, compute) {
	const proto = Object.getPrototypeOf(inst._zod);
	if (key in proto && installing !== inst._zod) {
		installing = void 0;
		return;
	}
	installing = inst._zod;
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			Object.defineProperty(this, key, breaker);
			const outer = broke;
			broke = false;
			try {
				const value = compute(this);
				if (broke) delete this[key];
				else Object.defineProperty(this, key, {
					configurable: true,
					writable: true,
					value
				});
				broke = broke || outer;
				return value;
			} catch (err) {
				delete this[key];
				broke = broke || outer;
				throw err;
			}
		},
		set(value) {
			Object.defineProperty(this, key, {
				configurable: true,
				writable: true,
				value
			});
		}
	});
}
/**
* Installs `key` on `inst`'s prototype, computed by `make` on first read and cached there as an own
* data property. One accessor per constructor rather than one per instance, because an own accessor
* puts every instance after the first into v8 dictionary mode. The key doubles as the sentinel.
*/
function installLazyProp(inst, key, make, enumerable) {
	const proto = claim(inst, key);
	if (!proto) return;
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			const desc = {
				configurable: true,
				writable: true,
				enumerable,
				value: void 0
			};
			Object.defineProperty(this, key, desc);
			desc.value = make(this);
			Object.defineProperty(this, key, desc);
			return desc.value;
		},
		set(value) {
			Object.defineProperty(this, key, {
				configurable: true,
				writable: true,
				enumerable,
				value
			});
		}
	});
}
/** Marks the thunk `_catch` synthesises for a constant catch value. `Function.length` cannot tell that thunk from a user callback — rest and defaulted parameters both report arity 0 — and a user callback reads `ctx.error`, whose issues only finalize correctly against the caller's per-parse error map. Provenance can say what arity cannot. A plain string key rather than `Symbol.for`, whose call at module scope no bundler can prove pure — the same shape that anchored `urlCanParse` into every build. */
var CONSTANT_CATCH = "~constantCatch";
/** Wraps a constant catch value in a thunk tagged with {@link CONSTANT_CATCH}. */
function constantCatch(value) {
	const fn = () => value;
	fn[CONSTANT_CATCH] = true;
	return fn;
}
// node_modules/zod/v4/core/core.js
var _a$1;
var _zodDesc = {
	value: void 0,
	enumerable: false
};
var _E = "captureStackTrace" in Error ? Error : null;
function newError(Definition) {
	const E = _E;
	if (E) {
		const saved = E.stackTraceLimit;
		if (typeof saved === "number") {
			try {
				E.stackTraceLimit = 0;
			} catch {
				_E = null;
				return new Definition();
			}
			try {
				return new Definition();
			} finally {
				E.stackTraceLimit = saved;
			}
		}
	}
	return new Definition();
}
/* @__NO_SIDE_EFFECTS__ */
function $constructor(name, initializer, proto, params) {
	const zodProto = {};
	function Internals(def) {
		this.def = def;
		this.constr = _;
		this.traits = /* @__PURE__ */ new Set();
	}
	Internals.prototype = zodProto;
	const protoMembers = proto;
	const initialized = protoMembers && /* @__PURE__ */ new WeakSet();
	function init(inst, def) {
		if (!inst._zod) {
			_zodDesc.value = new Internals(def);
			try {
				Object.defineProperty(inst, "_zod", _zodDesc);
			} finally {
				_zodDesc.value = void 0;
			}
		} else if (inst._zod.traits.has(name)) return;
		inst._zod.traits.add(name);
		initializer(inst, def);
		if (initialized) {
			const own = Object.getPrototypeOf(inst);
			const ctorProto = inst._zod.constr.prototype;
			let up = own;
			while (up && up !== ctorProto) up = Object.getPrototypeOf(up);
			const target = up ?? own;
			if (!initialized.has(target)) {
				initialized.add(target);
				members(target, protoMembers);
			}
		}
		const proto = _.prototype;
		for (const k in proto) {
			if (!Object.prototype.hasOwnProperty.call(proto, k)) continue;
			if (!(k in inst)) inst[k] = proto[k].bind(inst);
		}
	}
	const Parent = params?.Parent ?? Object;
	class Definition extends Parent {}
	Object.defineProperty(Definition, "name", { value: name });
	function _(def) {
		const inst = params?.Parent ? newError(Definition) : this;
		init(inst, def);
		const deferred = inst._zod.deferred;
		if (deferred) {
			for (const fn of deferred) fn();
			inst._zod.deferred = void 0;
		}
		const pp = globalThis.__zod_globalConfig?.postProcessor;
		if (pp) pp(inst);
		return inst;
	}
	Object.defineProperty(_, "init", { value: init });
	Object.defineProperty(_, Symbol.hasInstance, { value: (inst) => {
		if (params?.Parent && inst instanceof params.Parent) return true;
		return inst?._zod?.traits?.has(name);
	} });
	Object.defineProperty(_, "name", { value: name });
	return _;
}
var $ZodAsyncError = class extends Error {
	constructor() {
		super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
	}
};
var $ZodEncodeError = class extends Error {
	constructor(name) {
		super(`Encountered unidirectional transform during encode: ${name}`);
		this.name = "ZodEncodeError";
	}
};
(_a$1 = globalThis).__zod_globalConfig ?? (_a$1.__zod_globalConfig = {});
var globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
	if (newConfig) Object.assign(globalConfig, newConfig);
	return globalConfig;
}
// node_modules/zod/v4/core/errors.js
function _getMessage() {
	const internals = this._zod;
	internals.message ?? (internals.message = JSON.stringify(internals.def, jsonStringifyReplacer, 2));
	return internals.message;
}
function _setMessage(value) {
	this._zod.message = value;
}
var _messageDesc = {
	get: _getMessage,
	set: _setMessage,
	enumerable: true,
	configurable: true
};
var _issuesDesc = {
	value: void 0,
	enumerable: false
};
var _installedToString = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
var initializer$1 = (inst, def) => {
	inst.name = "$ZodError";
	_issuesDesc.value = def;
	Object.defineProperty(inst, "issues", _issuesDesc);
	_issuesDesc.value = void 0;
	Object.defineProperty(inst, "message", _messageDesc);
	const proto = Object.getPrototypeOf(inst);
	if (!_installedToString.has(proto)) {
		_installedToString.add(proto);
		Object.defineProperty(proto, "toString", {
			configurable: true,
			enumerable: false,
			get() {
				const value = () => this.message;
				Object.defineProperty(this, "toString", {
					value,
					configurable: true,
					writable: true
				});
				return value;
			},
			set(value) {
				Object.defineProperty(this, "toString", {
					value,
					configurable: true,
					writable: true
				});
			}
		});
	}
};
var $ZodError = /* @__PURE__ */ $constructor("$ZodError", initializer$1);
/** Get-or-create `obj[key]` as an own data property. A path segment naming an inherited member
* ("toString", "constructor") would otherwise read through to the prototype, and assigning
* "__proto__" would hit the setter instead of creating a key. */
function node(obj, key, make) {
	if (!Object.prototype.hasOwnProperty.call(obj, key)) {
		if (key === "__proto__") Object.defineProperty(obj, key, {
			value: make(),
			writable: true,
			enumerable: true,
			configurable: true
		});
		else obj[key] = make();
	}
	return obj[key];
}
function flattenError(error, mapper = (issue) => issue.message) {
	const fieldErrors = {};
	const formErrors = [];
	for (const sub of error.issues) if (sub.path.length > 0) node(fieldErrors, sub.path[0], () => []).push(mapper(sub));
	else formErrors.push(mapper(sub));
	return {
		formErrors,
		fieldErrors
	};
}
function formatError(error, mapper = (issue) => issue.message) {
	const fieldErrors = { _errors: [] };
	const processError = (error, path = []) => {
		for (const issue of error.issues) if (issue.code === "invalid_union" && issue.errors.length) issue.errors.map((issues) => processError({ issues }, [...path, ...issue.path]));
		else if (issue.code === "invalid_key") processError({ issues: issue.issues }, [...path, ...issue.path]);
		else if (issue.code === "invalid_element") processError({ issues: issue.issues }, [...path, ...issue.path]);
		else {
			const fullpath = [...path, ...issue.path];
			if (fullpath.length === 0) fieldErrors._errors.push(mapper(issue));
			else {
				let curr = fieldErrors;
				let i = 0;
				while (i < fullpath.length) {
					const el = fullpath[i];
					const terminal = i === fullpath.length - 1;
					if (el === "_errors") {
						if (terminal) curr._errors.push(mapper(issue));
						i++;
						continue;
					}
					if (!Object.prototype.hasOwnProperty.call(curr, el)) Object.defineProperty(curr, el, {
						value: { _errors: [] },
						enumerable: true,
						writable: true,
						configurable: true
					});
					const node = curr[el];
					if (terminal) node._errors.push(mapper(issue));
					curr = node;
					i++;
				}
			}
		}
	};
	processError(error);
	return fieldErrors;
}
// node_modules/zod/v4/core/parse.js
function finalizeParams(callee, params) {
	return {
		callee: params?.callee ?? callee,
		Err: params?.Err
	};
}
var _parse = (_Err) => {
	const fn = (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			async: false
		} : { async: false };
		const result = schema._zod.run({
			value,
			issues: []
		}, ctx);
		if (result instanceof Promise) throw new $ZodAsyncError();
		if (result.issues.length) {
			const e = new ((_params?.Err) ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
			captureStackTrace(e, _params?.callee ?? fn);
			throw e;
		}
		return result.value;
	};
	return fn;
};
var _parseAsync = (_Err) => {
	const fn = async (schema, value, _ctx, params) => {
		const ctx = _ctx ? {
			..._ctx,
			async: true
		} : { async: true };
		let result = schema._zod.run({
			value,
			issues: []
		}, ctx);
		if (result instanceof Promise) result = await result;
		if (result.issues.length) {
			const e = new ((params?.Err) ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
			captureStackTrace(e, params?.callee ?? fn);
			throw e;
		}
		return result.value;
	};
	return fn;
};
var _safeParse = (_Err) => (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: false
	} : { async: false };
	const result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) throw new $ZodAsyncError();
	return result.issues.length ? failure(_Err, result.issues, ctx) : {
		success: true,
		data: result.value
	};
};
function failure(Err, issues, ctx) {
	let error;
	return {
		success: false,
		get error() {
			if (!error) {
				error = new Err(issues.map((iss) => finalizeIssue(iss, ctx, config())));
				issues = void 0;
				ctx = void 0;
			}
			return error;
		},
		set error(e) {
			error = e;
			issues = void 0;
			ctx = void 0;
		}
	};
}
var _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: true
	} : { async: true };
	let result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) result = await result;
	return result.issues.length ? failure(_Err, result.issues, ctx) : {
		success: true,
		data: result.value
	};
};
var COMPILE_INVALID = /* @__PURE__ */ Symbol.for("zod.compile.invalid");
var COMPILE_FALLBACK = /* @__PURE__ */ Symbol.for("zod.compile.fallback");
var validate = ((schema, value, _ctx) => {
	const validator = schema._zod.bag.validator;
	if (validator !== void 0) {
		if (validator(value) !== COMPILE_INVALID) return true;
		if (validator.definite === true && _ctx === void 0) return false;
	}
	return validateFallback(schema, value, _ctx);
});
function validateFallback(schema, value, _ctx) {
	const ctx = _ctx ? {
		..._ctx,
		async: false,
		abortEarly: true
	} : {
		async: false,
		abortEarly: true
	};
	const fallbackRun = schema._zod.bag.fallbackRun;
	let result;
	if (fallbackRun) {
		ctx[COMPILE_FALLBACK] = true;
		result = fallbackRun({
			value,
			issues: []
		}, ctx);
	} else result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) throw new $ZodAsyncError();
	return result.issues.length === 0;
}
var validateAsync$1 = async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: true,
		abortEarly: true
	} : {
		async: true,
		abortEarly: true
	};
	let result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) result = await result;
	return result.issues.length === 0;
};
var _encode = (_Err) => {
	const parse = _parse(_Err);
	const fn = (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			direction: "backward"
		} : { direction: "backward" };
		return parse(schema, value, ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _decode = (_Err) => {
	const parse = _parse(_Err);
	const fn = (schema, value, _ctx, _params) => {
		return parse(schema, value, _ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _encodeAsync = (_Err) => {
	const parseAsync = _parseAsync(_Err);
	const fn = async (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			direction: "backward"
		} : { direction: "backward" };
		return await parseAsync(schema, value, ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _decodeAsync = (_Err) => {
	const parseAsync = _parseAsync(_Err);
	const fn = async (schema, value, _ctx, _params) => {
		return await parseAsync(schema, value, _ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _safeEncode = (_Err) => (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		direction: "backward"
	} : { direction: "backward" };
	return _safeParse(_Err)(schema, value, ctx);
};
var _safeDecode = (_Err) => (schema, value, _ctx) => {
	return _safeParse(_Err)(schema, value, _ctx);
};
var _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		direction: "backward"
	} : { direction: "backward" };
	return _safeParseAsync(_Err)(schema, value, ctx);
};
var _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
	return _safeParseAsync(_Err)(schema, value, _ctx);
};
// node_modules/zod/v4/core/regexes.js
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link cuid2} instead.
* See https://github.com/paralleldrive/cuid.
*/
var cuid = /^[cC][0-9a-z]{6,}$/;
var cuid2 = /^[0-9a-z]+$/;
var ulid = /^[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}$/;
var xid = /^[0-9a-vA-V]{20}$/;
var ksuid = /^[A-Za-z0-9]{27}$/;
var nanoid = /^[a-zA-Z0-9_-]{21}$/;
function nanoidOfLength(length) {
	return new RegExp(`^[a-zA-Z0-9_-]{${length}}$`);
}
/** ISO 8601-1 duration regex. Does not support the 8601-2 extensions like negative durations or fractional/negative components. */
var duration = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
/** A regex for any UUID-like identifier: 8-4-4-4-12 hex pattern */
var guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
/** Returns a regex for validating an RFC 9562/4122 UUID.
*
* @param version Optionally specify a version 1-8. If no version is specified, all versions are supported. */
var uuid = (version) => {
	if (!version) return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
	return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
/** Practical email validation */
var email = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
var _emoji$1 = `^(?=[\\s\\S]*[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\u20E3])[\\p{Extended_Pictographic}\\p{Emoji_Component}]+$`;
function emoji() {
	return new RegExp(_emoji$1, "u");
}
var ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
var cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
var cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
var base64url = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2,3})?$/;
var httpProtocol = /^https?$/;
var e164 = /^\+[1-9]\d{6,14}$/;
var dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
/** Anchors a pattern source. The interpolation lives here rather than at the call site because
* esbuild will not drop a `@__PURE__` call whose own argument interpolates a variable, but it
* will drop `anchor(dateSource)`. Keeping it inline pinned `date` into every bundle. */
function anchor(source) {
	return new RegExp(`^${source}$`);
}
var date = /*@__PURE__*/ anchor(dateSource);
function timeSource(args) {
	const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
	return typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : args.seconds ? `${hhmm}:[0-5]\\d(?:\\.\\d+)?` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
}
function time(args) {
	return new RegExp(`^${timeSource(args)}$`);
}
function datetime(args) {
	const opts = ["Z"];
	if (args.offset) opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
	const qualified = `${timeSource({
		precision: args.precision,
		seconds: true
	})}(?:${opts.join("|")})`;
	const timeRegex = args.local ? `${qualified}|${timeSource({ precision: args.precision })}` : qualified;
	return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
var anyString = /^[\s\S]{0,}$/;
var integer = /^-?\d+$/;
var number$1 = /^-?\d+(?:\.\d+)?$/;
var boolean$1 = /^(?:true|false)$/i;
var lowercase = /^[^A-Z]*$/;
var uppercase = /^[^a-z]*$/;
// node_modules/zod/v4/core/checks.js
var $ZodCheck = /*@__PURE__*/ $constructor("$ZodCheck", (inst, def) => {
	var _a;
	inst._zod ?? (inst._zod = {});
	inst._zod.def = def;
	(_a = inst._zod).onattach ?? (_a.onattach = []);
});
/** Default `when` for length-based checks: run only on non-nullish values with a `length`. */
var _whenHasLength = (payload) => {
	const val = payload.value;
	return !nullish(val) && val.length !== void 0;
};
var numericOriginMap = {
	number: "number",
	bigint: "bigint",
	object: "date"
};
var $ZodCheckLessThan = /*@__PURE__*/ $constructor("$ZodCheckLessThan", (inst, def) => {
	$ZodCheck.init(inst, def);
	const origin = numericOriginMap[typeof def.value];
	inst._zod.check = (payload) => {
		if (def.inclusive ? payload.value <= def.value : payload.value < def.value) return;
		payload.issues.push({
			origin: numericOriginMap[typeof payload.value] ?? origin,
			code: "too_big",
			maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
			input: payload.value,
			inclusive: def.inclusive,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckGreaterThan = /*@__PURE__*/ $constructor("$ZodCheckGreaterThan", (inst, def) => {
	$ZodCheck.init(inst, def);
	const origin = numericOriginMap[typeof def.value];
	inst._zod.check = (payload) => {
		if (def.inclusive ? payload.value >= def.value : payload.value > def.value) return;
		payload.issues.push({
			origin: numericOriginMap[typeof payload.value] ?? origin,
			code: "too_small",
			minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
			input: payload.value,
			inclusive: def.inclusive,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckMultipleOf = /*@__PURE__*/ $constructor("$ZodCheckMultipleOf", (inst, def) => {
	$ZodCheck.init(inst, def);
	inst._zod.check = (payload) => {
		if (typeof payload.value !== typeof def.value) throw new Error("Cannot mix number and bigint in multiple_of check.");
		if (typeof payload.value === "bigint" ? def.value !== BigInt(0) && payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0) return;
		payload.issues.push({
			origin: typeof payload.value,
			code: "not_multiple_of",
			divisor: def.value,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckNumberFormat = /*@__PURE__*/ $constructor("$ZodCheckNumberFormat", (inst, def) => {
	$ZodCheck.init(inst, def);
	def.format = def.format || "float64";
	const isInt = def.format?.includes("int");
	const origin = isInt ? "int" : "number";
	const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
	inst._zod.check = (payload) => {
		const input = payload.value;
		if (isInt) {
			if (!Number.isInteger(input)) {
				payload.issues.push({
					expected: origin,
					format: def.format,
					code: "invalid_type",
					continue: false,
					input,
					inst
				});
				return;
			}
			if (!Number.isSafeInteger(input)) {
				if (input > 0) payload.issues.push({
					input,
					code: "too_big",
					maximum: Number.MAX_SAFE_INTEGER,
					note: "Integers must be within the safe integer range.",
					inst,
					origin,
					inclusive: true,
					continue: !def.abort
				});
				else payload.issues.push({
					input,
					code: "too_small",
					minimum: Number.MIN_SAFE_INTEGER,
					note: "Integers must be within the safe integer range.",
					inst,
					origin,
					inclusive: true,
					continue: !def.abort
				});
				return;
			}
		}
		if (input < minimum) payload.issues.push({
			origin: "number",
			input,
			code: "too_small",
			minimum,
			inclusive: true,
			inst,
			continue: !def.abort
		});
		if (input > maximum) payload.issues.push({
			origin: "number",
			input,
			code: "too_big",
			maximum,
			inclusive: true,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckMaxLength = /*@__PURE__*/ $constructor("$ZodCheckMaxLength", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		if ((typeof input === "string" && units > def.maximum ? codePointLength(input) : units) <= def.maximum) return;
		const origin = getLengthableOrigin(input);
		payload.issues.push({
			origin,
			code: "too_big",
			maximum: def.maximum,
			inclusive: true,
			input,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckMinLength = /*@__PURE__*/ $constructor("$ZodCheckMinLength", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		if ((typeof input === "string" && units >= def.minimum && units < def.minimum * 2 ? codePointLength(input) : units) >= def.minimum) return;
		const origin = getLengthableOrigin(input);
		payload.issues.push({
			origin,
			code: "too_small",
			minimum: def.minimum,
			inclusive: true,
			input,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckLengthEquals = /*@__PURE__*/ $constructor("$ZodCheckLengthEquals", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		const length = typeof input === "string" && units >= def.length && units <= def.length * 2 ? codePointLength(input) : units;
		if (length === def.length) return;
		const origin = getLengthableOrigin(input);
		const tooBig = length > def.length;
		payload.issues.push({
			origin,
			...tooBig ? {
				code: "too_big",
				maximum: def.length
			} : {
				code: "too_small",
				minimum: def.length
			},
			inclusive: true,
			exact: true,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckStringFormat = /*@__PURE__*/ $constructor("$ZodCheckStringFormat", (inst, def) => {
	var _a, _b;
	$ZodCheck.init(inst, def);
	if (def.pattern) (_a = inst._zod).check ?? (_a.check = (payload) => {
		def.pattern.lastIndex = 0;
		if (def.pattern.test(payload.value)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: def.format,
			input: payload.value,
			...def.pattern ? { pattern: def.pattern.toString() } : {},
			inst,
			continue: !def.abort
		});
	});
	else (_b = inst._zod).check ?? (_b.check = () => {});
});
var $ZodCheckRegex = /*@__PURE__*/ $constructor("$ZodCheckRegex", (inst, def) => {
	$ZodCheckStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		def.pattern.lastIndex = 0;
		if (def.pattern.test(payload.value)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "regex",
			input: payload.value,
			pattern: def.pattern.toString(),
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckLowerCase = /*@__PURE__*/ $constructor("$ZodCheckLowerCase", (inst, def) => {
	def.pattern ?? (def.pattern = lowercase);
	$ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckUpperCase = /*@__PURE__*/ $constructor("$ZodCheckUpperCase", (inst, def) => {
	def.pattern ?? (def.pattern = uppercase);
	$ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckIncludes = /*@__PURE__*/ $constructor("$ZodCheckIncludes", (inst, def) => {
	$ZodCheck.init(inst, def);
	const escapedRegex = escapeRegex(def.includes);
	def.pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position},}${escapedRegex}` : escapedRegex);
	inst._zod.check = (payload) => {
		if (payload.value.includes(def.includes, def.position)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "includes",
			includes: def.includes,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckStartsWith = /*@__PURE__*/ $constructor("$ZodCheckStartsWith", (inst, def) => {
	$ZodCheck.init(inst, def);
	const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
	def.pattern ?? (def.pattern = pattern);
	inst._zod.check = (payload) => {
		if (payload.value.startsWith(def.prefix)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "starts_with",
			prefix: def.prefix,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckEndsWith = /*@__PURE__*/ $constructor("$ZodCheckEndsWith", (inst, def) => {
	$ZodCheck.init(inst, def);
	const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
	def.pattern ?? (def.pattern = pattern);
	inst._zod.check = (payload) => {
		if (payload.value.endsWith(def.suffix)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "ends_with",
			suffix: def.suffix,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckOverwrite = /*@__PURE__*/ $constructor("$ZodCheckOverwrite", (inst, def) => {
	$ZodCheck.init(inst, def);
	inst._zod.check = (payload) => {
		payload.value = def.tx(payload.value);
	};
});
// node_modules/zod/v4/core/doc.js
var Doc = class {
	constructor(args = [], closed = {}) {
		this.content = [];
		this.indent = 0;
		this.args = args;
		this.closed = closed;
	}
	indented(fn) {
		this.indent += 1;
		try {
			fn(this);
		} finally {
			this.indent -= 1;
		}
	}
	write(arg) {
		if (typeof arg === "function") {
			arg(this, { execution: "sync" });
			arg(this, { execution: "async" });
			return;
		}
		const lines = arg.split("\n").filter((x) => x);
		const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
		const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
		for (const line of dedented) this.content.push(line);
	}
	compile() {
		const F = Function;
		const content = this?.content ?? [``];
		return new F(...Object.keys(this.closed), `return function (${this.args.join(", ")}) {\n${content.join("\n")}\n};`)(...Object.values(this.closed));
	}
};
// node_modules/zod/v4/core/versions.js
var version = {
	major: 4,
	minor: 6,
	patch: 7
};
// node_modules/zod/v4/core/schemas.js
var $ZodType = /*@__PURE__*/ $constructor("$ZodType", (inst, def) => {
	var _a;
	inst ?? (inst = {});
	inst._zod.def = def;
	inst._zod.bag = inst._zod.bag || {};
	inst._zod.version = version;
	const defChecks = inst._zod.def.checks;
	const checks = inst._zod.traits.has("$ZodCheck") ? [inst, ...defChecks ?? []] : defChecks?.length ? [...defChecks] : [];
	for (const ch of checks) for (const fn of ch._zod.onattach) fn(inst);
	if (checks.length === 0) {
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred?.push(() => {
			inst._zod.run = inst._zod.parse;
		});
	} else {
		const runChecks = (payload, checks, ctx) => {
			if (payload.memo) return payload;
			let isAborted = aborted(payload);
			let asyncResult;
			for (const ch of checks) {
				if (ch._zod.def.when) {
					if (explicitlyAborted(payload)) continue;
					if (!ch._zod.def.when(payload)) continue;
				} else if (isAborted) continue;
				const currLen = payload.issues.length;
				const _ = ch._zod.check(payload);
				if (_ instanceof Promise && ctx?.async === false) throw new $ZodAsyncError();
				if (asyncResult || _ instanceof Promise) asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
					await _;
					if (payload.issues.length === currLen) return;
					attachSchema(payload.issues, currLen, inst);
					if (!isAborted) isAborted = aborted(payload, currLen);
				});
				else {
					if (payload.issues.length === currLen) continue;
					attachSchema(payload.issues, currLen, inst);
					if (!isAborted) isAborted = aborted(payload, currLen);
				}
			}
			if (asyncResult) return asyncResult.then(() => {
				return payload;
			});
			return payload;
		};
		const handleCanaryResult = (canary, payload, ctx) => {
			if (aborted(canary)) {
				canary.aborted = true;
				return canary;
			}
			const checkResult = runChecks(payload, checks, ctx);
			if (checkResult instanceof Promise) {
				if (ctx.async === false) throw new $ZodAsyncError();
				return checkResult.then((checkResult) => inst._zod.parse(checkResult, ctx));
			}
			return inst._zod.parse(checkResult, ctx);
		};
		inst._zod.run = (payload, ctx) => {
			if (ctx.skipChecks) return inst._zod.parse(payload, ctx);
			if (ctx.direction === "backward") {
				const canary = inst._zod.parse({
					value: payload.value,
					issues: []
				}, {
					...ctx,
					skipChecks: true
				});
				if (canary instanceof Promise) return canary.then((canary) => {
					return handleCanaryResult(canary, payload, ctx);
				});
				return handleCanaryResult(canary, payload, ctx);
			}
			const result = inst._zod.parse(payload, ctx);
			if (result instanceof Promise) {
				if (ctx.async === false) throw new $ZodAsyncError();
				return result.then((result) => runChecks(result, checks, ctx));
			}
			return runChecks(result, checks, ctx);
		};
	}
}, {
	get "~standard"() {
		return hide(this, "~standard", standardProps(this));
	},
	set "~standard"(value) {
		own(this, "~standard", value);
	}
});
/** The Standard Schema surface for `inst`. Shared so wrappers can extend it without forcing it. */
var toStandardResult = (r, ctx) => r.issues.length ? { issues: r.issues.map((iss) => finalizeIssue(iss, ctx, config())) } : { value: r.value };
async function validateAsync(inst, value) {
	const ctx = { async: true };
	return toStandardResult(await inst._zod.run({
		value,
		issues: []
	}, ctx), ctx);
}
function standardProps(inst) {
	return {
		validate: (value) => {
			const ctx = { async: false };
			try {
				const r = inst._zod.run({
					value,
					issues: []
				}, ctx);
				if (!(r instanceof Promise)) return toStandardResult(r, ctx);
			} catch (_) {}
			return validateAsync(inst, value);
		},
		vendor: "zod",
		version: 1
	};
}
var $ZodString = /*@__PURE__*/ $constructor("$ZodString", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = def.pattern ?? anyString;
	inst._zod.parse = (payload, _) => {
		if (def.coerce) try {
			payload.value = String(payload.value);
		} catch (_) {}
		if (typeof payload.value === "string") return payload;
		payload.issues.push({
			expected: "string",
			code: "invalid_type",
			input: payload.value,
			inst
		});
		return payload;
	};
});
var $ZodStringFormat = /*@__PURE__*/ $constructor("$ZodStringFormat", (inst, def) => {
	$ZodCheckStringFormat.init(inst, def);
	$ZodString.init(inst, def);
});
var $ZodGUID = /*@__PURE__*/ $constructor("$ZodGUID", (inst, def) => {
	def.pattern ?? (def.pattern = guid);
	$ZodStringFormat.init(inst, def);
});
var $ZodUUID = /*@__PURE__*/ $constructor("$ZodUUID", (inst, def) => {
	if (def.version) {
		const v = {
			v1: 1,
			v2: 2,
			v3: 3,
			v4: 4,
			v5: 5,
			v6: 6,
			v7: 7,
			v8: 8
		}[def.version];
		if (v === void 0) throw new Error(`Invalid UUID version: "${def.version}"`);
		def.pattern ?? (def.pattern = uuid(v));
	} else def.pattern ?? (def.pattern = uuid());
	$ZodStringFormat.init(inst, def);
});
var $ZodEmail = /*@__PURE__*/ $constructor("$ZodEmail", (inst, def) => {
	def.pattern ?? (def.pattern = email);
	$ZodStringFormat.init(inst, def);
});
function canParseURL(input) {
	try {
		if (typeof URL !== "undefined" && typeof URL.canParse === "function") return URL.canParse(input);
		new URL(input);
		return true;
	} catch {
		return false;
	}
}
function validateURL(trimmed, def) {
	if (!("normalize" in def) && !("hostname" in def) && !("protocol" in def)) return canParseURL(trimmed) || 2;
	return parseURLObject(trimmed, def);
}
/** Parses a URL while preserving the non-normalizing HTTP guard. */
function parseURLObject(trimmed, def) {
	if (!def.normalize && def.protocol?.source === httpProtocol.source && !/^https?:\/\//i.test(trimmed)) return 1;
	try {
		if (typeof URL !== "undefined") {
			const URLStatic = URL;
			if (typeof URLStatic.parse === "function") return URLStatic.parse(trimmed) ?? 2;
		}
		return new URL(trimmed);
	} catch {
		return 2;
	}
}
var asciiTabOrNewline = /[\t\n\r]/g;
/** The URL parser deletes every ASCII tab, LF and CR from its input before it parses, so `new URL("https://exa\nmple.com")` reports on `example.com`. Applying the same deletion to the returned value closes the half of that divergence which can move the host; the parser's other rewrite, stripping C0 controls at the edges, cannot. */
function stripTabAndNewline(value) {
	return value.replace(asciiTabOrNewline, "");
}
function urlHostnameOk(url, hostname) {
	hostname.lastIndex = 0;
	return hostname.test(url.hostname);
}
function urlProtocolOk(url, protocol) {
	protocol.lastIndex = 0;
	return protocol.test(url.protocol.endsWith(":") ? url.protocol.slice(0, -1) : url.protocol);
}
var $ZodURL = /*@__PURE__*/ $constructor("$ZodURL", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		try {
			const trimmed = payload.value.trim();
			const url = validateURL(trimmed, def);
			if (url === 1) {
				payload.issues.push({
					code: "invalid_format",
					format: "url",
					note: "Invalid URL format",
					input: payload.value,
					inst,
					continue: !def.abort
				});
				return;
			}
			if (url === 2) {
				payload.issues.push({
					code: "invalid_format",
					format: "url",
					input: payload.value,
					inst,
					continue: !def.abort
				});
				return;
			}
			if (url === true) {
				payload.value = stripTabAndNewline(trimmed);
				return;
			}
			if (def.hostname && !urlHostnameOk(url, def.hostname)) payload.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid hostname",
				pattern: def.hostname.source,
				input: payload.value,
				inst,
				continue: !def.abort
			});
			if (def.protocol && !urlProtocolOk(url, def.protocol)) payload.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid protocol",
				pattern: def.protocol.source,
				input: payload.value,
				inst,
				continue: !def.abort
			});
			payload.value = def.normalize ? url.href : stripTabAndNewline(trimmed);
			return;
		} catch (_) {
			payload.issues.push({
				code: "invalid_format",
				format: "url",
				input: payload.value,
				inst,
				continue: !def.abort
			});
		}
	};
});
var $ZodEmoji = /*@__PURE__*/ $constructor("$ZodEmoji", (inst, def) => {
	def.pattern ?? (def.pattern = emoji());
	$ZodStringFormat.init(inst, def);
});
var $ZodNanoID = /*@__PURE__*/ $constructor("$ZodNanoID", (inst, def) => {
	if (def.length !== void 0 && (!Number.isInteger(def.length) || def.length < 1)) throw new Error(`Invalid nanoid length: ${def.length}`);
	def.pattern ?? (def.pattern = def.length === void 0 ? nanoid : nanoidOfLength(def.length));
	$ZodStringFormat.init(inst, def);
});
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link $ZodCUID2} instead.
* See https://github.com/paralleldrive/cuid.
*/
var $ZodCUID = /*@__PURE__*/ $constructor("$ZodCUID", (inst, def) => {
	def.pattern ?? (def.pattern = cuid);
	$ZodStringFormat.init(inst, def);
});
var $ZodCUID2 = /*@__PURE__*/ $constructor("$ZodCUID2", (inst, def) => {
	def.pattern ?? (def.pattern = cuid2);
	$ZodStringFormat.init(inst, def);
});
var $ZodULID = /*@__PURE__*/ $constructor("$ZodULID", (inst, def) => {
	def.pattern ?? (def.pattern = ulid);
	$ZodStringFormat.init(inst, def);
});
var $ZodXID = /*@__PURE__*/ $constructor("$ZodXID", (inst, def) => {
	def.pattern ?? (def.pattern = xid);
	$ZodStringFormat.init(inst, def);
});
var $ZodKSUID = /*@__PURE__*/ $constructor("$ZodKSUID", (inst, def) => {
	def.pattern ?? (def.pattern = ksuid);
	$ZodStringFormat.init(inst, def);
});
var $ZodISODateTime = /*@__PURE__*/ $constructor("$ZodISODateTime", (inst, def) => {
	def.pattern ?? (def.pattern = datetime(def));
	$ZodStringFormat.init(inst, def);
});
var $ZodISODate = /*@__PURE__*/ $constructor("$ZodISODate", (inst, def) => {
	def.pattern ?? (def.pattern = date);
	$ZodStringFormat.init(inst, def);
});
var $ZodISOTime = /*@__PURE__*/ $constructor("$ZodISOTime", (inst, def) => {
	def.pattern ?? (def.pattern = time(def));
	$ZodStringFormat.init(inst, def);
});
var $ZodISODuration = /*@__PURE__*/ $constructor("$ZodISODuration", (inst, def) => {
	def.pattern ?? (def.pattern = duration);
	$ZodStringFormat.init(inst, def);
});
var $ZodIPv4 = /*@__PURE__*/ $constructor("$ZodIPv4", (inst, def) => {
	def.pattern ?? (def.pattern = ipv4);
	$ZodStringFormat.init(inst, def);
});
/** An IPv6 address is written with hex digits, colons and dots, and nothing else. The guard is what makes the check below an IPv6 check: `new URL("http://[...]")` parses an authority, not an address, so `@` and `\` re-delimit it and `"::@1\\"` validates against the host `0.0.0.1`. The URL parser also deletes ASCII tab, LF and CR rather than failing, which is how `"::1\n"` validated as `::1`. */
var ipv6Alphabet = /^[0-9a-fA-F:.]+$/;
function isValidIPv6(value) {
	if (!ipv6Alphabet.test(value)) return false;
	return canParseURL(`http://[${value}]`);
}
var $ZodIPv6 = /*@__PURE__*/ $constructor("$ZodIPv6", (inst, def) => {
	def.pattern ?? (def.pattern = ipv6);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (!isValidIPv6(payload.value)) payload.issues.push({
			code: "invalid_format",
			format: "ipv6",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCIDRv4 = /*@__PURE__*/ $constructor("$ZodCIDRv4", (inst, def) => {
	def.pattern ?? (def.pattern = cidrv4);
	$ZodStringFormat.init(inst, def);
});
function isValidCIDRv6(value) {
	const parts = value.split("/");
	if (parts.length !== 2) return false;
	const [address, prefix] = parts;
	if (!prefix) return false;
	const prefixNum = Number(prefix);
	if (`${prefixNum}` !== prefix) return false;
	if (prefixNum < 0 || prefixNum > 128) return false;
	return isValidIPv6(address);
}
var $ZodCIDRv6 = /*@__PURE__*/ $constructor("$ZodCIDRv6", (inst, def) => {
	def.pattern ?? (def.pattern = cidrv6);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (!isValidCIDRv6(payload.value)) payload.issues.push({
			code: "invalid_format",
			format: "cidrv6",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
function isValidBase64(data) {
	if (data === "") return true;
	if (/\s/.test(data)) return false;
	if (data.length % 4 !== 0) return false;
	try {
		atob(data);
		return true;
	} catch {
		return false;
	}
}
var base64Charset = /^[0-9a-zA-Z+/]*={0,2}$/;
var $ZodBase64 = /*@__PURE__*/ $constructor("$ZodBase64", (inst, def) => {
	def.pattern ?? (def.pattern = base64Charset);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidBase64(payload.value)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "base64",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var base64urlCharset = /^[A-Za-z0-9_-]*$/;
function isValidBase64URL(data) {
	if (!base64urlCharset.test(data)) return false;
	const base64 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
	return isValidBase64(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
}
var $ZodBase64URL = /*@__PURE__*/ $constructor("$ZodBase64URL", (inst, def) => {
	def.pattern ?? (def.pattern = base64urlCharset);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidBase64URL(payload.value)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "base64url",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodE164 = /*@__PURE__*/ $constructor("$ZodE164", (inst, def) => {
	def.pattern ?? (def.pattern = e164);
	$ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
	try {
		const tokensParts = token.split(".");
		if (tokensParts.length !== 3) return false;
		const [header] = tokensParts;
		if (!header) return false;
		const parsedHeader = JSON.parse(atob(header));
		if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT") return false;
		if (!parsedHeader.alg) return false;
		if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm)) return false;
		return true;
	} catch {
		return false;
	}
}
var $ZodJWT = /*@__PURE__*/ $constructor("$ZodJWT", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidJWT(payload.value, def.alg)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "jwt",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodNumber = /*@__PURE__*/ $constructor("$ZodNumber", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = number$1;
	inst._zod.parse = (payload, _ctx) => {
		if (def.coerce) try {
			payload.value = Number(payload.value);
		} catch (_) {}
		const input = payload.value;
		if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) return payload;
		const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? String(input) : void 0 : void 0;
		payload.issues.push({
			expected: "number",
			code: "invalid_type",
			input,
			inst,
			...received ? { received } : {}
		});
		return payload;
	};
});
var $ZodNumberFormat = /*@__PURE__*/ $constructor("$ZodNumberFormat", (inst, def) => {
	$ZodCheckNumberFormat.init(inst, def);
	$ZodNumber.init(inst, def);
});
var $ZodBoolean = /*@__PURE__*/ $constructor("$ZodBoolean", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = boolean$1;
	inst._zod.parse = (payload, _ctx) => {
		if (def.coerce) try {
			payload.value = Boolean(payload.value);
		} catch (_) {}
		const input = payload.value;
		if (typeof input === "boolean") return payload;
		payload.issues.push({
			expected: "boolean",
			code: "invalid_type",
			input,
			inst
		});
		return payload;
	};
});
var $ZodUnknown = /*@__PURE__*/ $constructor("$ZodUnknown", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload) => payload;
});
var $ZodNever = /*@__PURE__*/ $constructor("$ZodNever", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, _ctx) => {
		payload.issues.push({
			expected: "never",
			code: "invalid_type",
			input: payload.value,
			inst
		});
		return payload;
	};
});
function capSize(inst, size) {
	const caps = sizeCaps(inst._zod.def.checks);
	if (!caps.length) return;
	const cap = Math.min(...caps.map((c) => c[0]));
	const parse = inst._zod.parse;
	inst._zod.parse = (payload, ctx) => {
		const n = size(payload.value);
		if (n > cap && !ctx?.skipChecks && ctx?.direction !== "backward") {
			for (const [max, ch] of sizeCaps(inst._zod.def.checks)) if (n > max && ch._zod.def.when(payload)) {
				const start = payload.issues.length;
				ch._zod.check(payload);
				payload.issues[start].continue = false;
				attachSchema(payload.issues, start, inst);
				return payload;
			}
		}
		return parse(payload, ctx);
	};
}
var arraySize = (input) => Array.isArray(input) ? input.length : -1;
function handleArrayResult(result, final, index) {
	if (result.issues.length) final.issues.push(...prefixIssues(index, result.issues));
	final.value[index] = result.value;
}
var $ZodArray = /*@__PURE__*/ $constructor("$ZodArray", (inst, def) => {
	$ZodType.init(inst, def);
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		if (!Array.isArray(input)) {
			payload.issues.push({
				expected: "array",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		payload.value = memo ? memo.alloc(inst, payload, Array(input.length), ctx) : Array(input.length);
		const proms = [];
		const abortEarly = ctx?.abortEarly;
		for (let i = 0; i < input.length; i++) {
			const item = input[i];
			const result = def.element._zod.run({
				value: item,
				issues: []
			}, ctx);
			if (result instanceof Promise) proms.push(result.then((result) => handleArrayResult(result, payload, i)));
			else {
				handleArrayResult(result, payload, i);
				if (abortEarly && result.issues.length !== 0 && aborted(result)) break;
			}
		}
		if (proms.length) return Promise.all(proms).then(() => payload);
		return payload;
	};
	capSize(inst, arraySize);
});
function handlePropertyResult(result, final, key, input, optin, optout) {
	const isPresent = key in input;
	const isOptionalOut = optout === "optional";
	if (!isPresent && isOptionalOut && optin === "optional") return;
	if (result.issues.length) {
		if (optin !== void 0 && isOptionalOut && !isPresent) return;
		final.issues.push(...prefixIssues(key, result.issues));
	}
	if (!isPresent && optin === void 0) {
		if (!result.issues.length) final.issues.push({
			code: "invalid_type",
			expected: "nonoptional",
			input: void 0,
			path: [key]
		});
		return;
	}
	if (result.value === void 0) {
		if (isPresent || optin === "defaulted" && !isOptionalOut) final.value[key] = void 0;
	} else final.value[key] = result.value;
}
var NO_SYMBOL_KEYS = [];
function normalizeDef(def) {
	const keys = Object.keys(def.shape);
	const ownSymbols = Object.getOwnPropertySymbols(def.shape);
	const symbolKeys = ownSymbols.length ? ownSymbols : NO_SYMBOL_KEYS;
	const allKeys = symbolKeys.length ? [...keys, ...symbolKeys] : keys;
	for (const k of allKeys) if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) throw new Error(`Invalid element at key "${String(k)}": expected a Zod schema`);
	const okeys = optionalKeys(def.shape);
	return {
		...def,
		allKeys,
		symbolKeys,
		keySet: new Set(keys),
		numKeys: keys.length,
		optionalKeys: new Set(okeys)
	};
}
function handleCatchall(proms, input, payload, ctx, def, inst, abortEarly) {
	const unrecognized = [];
	const keySet = def.keySet;
	const _catchall = def.catchall._zod;
	const t = _catchall.def.type;
	const optin = _catchall.optin;
	const optout = _catchall.optout;
	let seen = 0;
	for (const key in input) {
		if (abortEarly && payload.issues.length !== seen) {
			if (aborted(payload, seen)) break;
			seen = payload.issues.length;
		}
		if (keySet.has(key)) continue;
		if (key === "__proto__") {
			if (t === "never") unrecognized.push(key);
			continue;
		}
		if (t === "never") {
			unrecognized.push(key);
			continue;
		}
		const r = _catchall.run({
			value: input[key],
			issues: []
		}, ctx);
		if (r instanceof Promise) proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
		else handlePropertyResult(r, payload, key, input, optin, optout);
	}
	if (unrecognized.length) payload.issues.push({
		code: "unrecognized_keys",
		keys: unrecognized,
		input,
		inst,
		continue: true
	});
	if (!proms.length) return payload;
	return Promise.all(proms).then(() => {
		return payload;
	});
}
var $ZodObject = /*@__PURE__*/ $constructor("$ZodObject", (inst, def) => {
	$ZodType.init(inst, def);
	const desc = Object.getOwnPropertyDescriptor(def, "shape");
	const sh = desc?.get ? desc.get.raw : def.shape ?? {};
	if (sh) {
		const get = () => {
			const newSh = { ...sh };
			Object.defineProperty(def, "shape", { value: newSh });
			get.raw = newSh;
			return newSh;
		};
		get.raw = sh;
		Object.defineProperty(def, "shape", { get });
	}
	const _normalized = cached(() => normalizeDef(def));
	defineLazyInternal(inst, "propValues", (zod) => {
		const shape = zod.def.shape;
		const propValues = {};
		for (const key in shape) {
			const field = shape[key]._zod;
			if (field.values) {
				if (!Object.prototype.hasOwnProperty.call(propValues, key)) assignProp(propValues, key, /* @__PURE__ */ new Set());
				for (const v of field.values) propValues[key].add(v);
				if (field.optin !== void 0) propValues[key].add(void 0);
			}
		}
		return propValues;
	});
	const isObject = isObject$1;
	const catchall = def.catchall;
	let value;
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		value ?? (value = _normalized.value);
		const input = payload.value;
		if (!isObject(input)) {
			payload.issues.push({
				expected: "object",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
		const proms = [];
		const shape = value.shape;
		const abortEarly = ctx?.abortEarly;
		let seen = payload.issues.length;
		for (const key of value.allKeys) {
			if (abortEarly && payload.issues.length !== seen) {
				if (aborted(payload, seen)) break;
				seen = payload.issues.length;
			}
			if (key === "__proto__") continue;
			const el = shape[key];
			const optin = el._zod.optin;
			const optout = el._zod.optout;
			const r = el._zod.run({
				value: input[key],
				issues: []
			}, ctx);
			if (r instanceof Promise) proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
			else handlePropertyResult(r, payload, key, input, optin, optout);
		}
		if (!catchall) return proms.length ? Promise.all(proms).then(() => payload) : payload;
		return handleCatchall(proms, input, payload, ctx, _normalized.value, inst, abortEarly === true);
	};
});
var $ZodObjectJIT = /*@__PURE__*/ $constructor("$ZodObjectJIT", (inst, def) => {
	$ZodObject.init(inst, def);
	const superParse = inst._zod.parse;
	const _normalized = cached(() => normalizeDef(def));
	const memo = globalConfig.memoizer;
	const generateFastpass = (shape) => {
		const normalized = _normalized.value;
		const syms = normalized.symbolKeys;
		const doc = new Doc(["payload", "ctx"], {
			shape,
			inst,
			memo,
			syms
		});
		const parseStr = (k) => `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
		const prefixStr = (id, k) => `
          let ${id}_ab = false;
          for (let i = 0; i < ${id}.issues.length; i++) {
            const iss = ${id}.issues[i];
            iss.path = iss.path ? [${k}, ...iss.path] : [${k}];
            payload.issues.push(iss);
            if (iss.continue !== true) ${id}_ab = true;
          }
          if (${id}_ab && ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }`;
		doc.write(`const input = payload.value;`);
		const ids = Object.create(null);
		let counter = 0;
		for (const key of normalized.allKeys) ids[key] = `key_${counter++}`;
		doc.write(memo ? `const newResult = memo.alloc(inst, payload, {}, ctx);` : `const newResult = {};`);
		for (const key of normalized.allKeys) {
			if (key === "__proto__") continue;
			const id = ids[key];
			const k = typeof key === "symbol" ? `syms[${syms.indexOf(key)}]` : esc(key);
			const isPresent = `${k} in input`;
			const schema = shape[key];
			const optin = schema?._zod?.optin;
			const isOptionalIn = optin !== void 0;
			const isOptionalOut = schema?._zod?.optout === "optional";
			doc.write(`const ${id} = ${parseStr(k)};`);
			if (isOptionalIn && isOptionalOut) {
				const assign = optin === "optional" ? `${id}_present` : `${id}.value !== undefined || ${id}_present`;
				doc.write(`
        const ${id}_present = ${isPresent};
        if (!${id}.issues.length || ${id}_present) {
          if (${id}.issues.length) {${prefixStr(id, k)}
          }

          if (${assign}) {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
			} else if (!isOptionalIn) doc.write(`
        const ${id}_present = ${isPresent};
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
          if (ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }
        }

        if (${id}_present) {
          newResult[${k}] = ${id}.value;
        }

      `);
			else {
				doc.write(`
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
      `);
				if (optin === "defaulted") doc.write(`newResult[${k}] = ${id}.value;`);
				else doc.write(`
        if (${id}.value !== undefined || ${isPresent}) {
          newResult[${k}] = ${id}.value;
        }
      `);
			}
		}
		doc.write(`payload.value = newResult;`);
		doc.write(`return payload;`);
		return doc.compile();
	};
	let fastpass;
	const isObject = isObject$1;
	const jit = !globalConfig.jitless;
	const fastEnabled = jit && allowsEval.value;
	const catchall = def.catchall;
	let value;
	inst._zod.parse = (payload, ctx) => {
		value ?? (value = _normalized.value);
		const input = payload.value;
		if (!isObject(input)) {
			payload.issues.push({
				expected: "object",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		if (jit && fastEnabled && ctx?.async === false && ctx.jitless !== true) {
			if (!fastpass) fastpass = generateFastpass(def.shape);
			payload = fastpass(payload, ctx);
			if (!catchall) return payload;
			return handleCatchall([], input, payload, ctx, value, inst, ctx?.abortEarly === true);
		}
		return superParse(payload, ctx);
	};
});
function handleUnionResults(results, final, inst, ctx) {
	for (const result of results) if (result.issues.length === 0) {
		final.value = result.value;
		return final;
	}
	const nonaborted = results.filter((r) => !aborted(r));
	if (nonaborted.length === 1) {
		final.value = nonaborted[0].value;
		return nonaborted[0];
	}
	final.issues.push({
		code: "invalid_union",
		input: final.value,
		inst,
		errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
	});
	return final;
}
var $ZodUnion = /*@__PURE__*/ $constructor("$ZodUnion", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.options.some((o) => o._zod.optin === "defaulted") ? "defaulted" : zod.def.options.some((o) => o._zod.optin !== void 0) ? "optional" : void 0);
	defineLazyInternal(inst, "optout", (zod) => zod.def.options.some((o) => o._zod.optout === "optional") ? "optional" : void 0);
	defineLazyInternal(inst, "values", (zod) => {
		if (zod.def.options.every((o) => o._zod.values)) return new Set(zod.def.options.flatMap((option) => Array.from(option._zod.values)));
	});
	defineLazyInternal(inst, "pattern", (zod) => {
		if (zod.def.options.every((o) => o._zod.pattern)) {
			const patterns = zod.def.options.map((o) => o._zod.pattern);
			return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
		}
	});
	const first = def.options.length === 1 ? def.options[0]._zod.run : null;
	inst._zod.parse = (payload, ctx) => {
		if (first) return first(payload, ctx);
		let async = false;
		const results = [];
		for (const option of def.options) {
			const result = option._zod.run({
				value: payload.value,
				issues: []
			}, ctx);
			if (result instanceof Promise) {
				results.push(result);
				async = true;
			} else {
				if (result.issues.length === 0) return result;
				results.push(result);
			}
		}
		if (!async) return handleUnionResults(results, payload, inst, ctx);
		return Promise.all(results).then((results) => {
			return handleUnionResults(results, payload, inst, ctx);
		});
	};
});
var $ZodIntersection = /*@__PURE__*/ $constructor("$ZodIntersection", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		const left = def.left._zod.run({
			value: input,
			issues: []
		}, ctx);
		const right = def.right._zod.run({
			value: input,
			issues: []
		}, ctx);
		if (left instanceof Promise || right instanceof Promise) return Promise.all([left, right]).then(([left, right]) => {
			return handleIntersectionResults(payload, left, right);
		});
		return handleIntersectionResults(payload, left, right);
	};
});
function mergeValues(a, b) {
	if (a === b) return {
		valid: true,
		data: a
	};
	if (a instanceof Date && b instanceof Date && +a === +b) return {
		valid: true,
		data: a
	};
	if (isPlainObject(a) && isPlainObject(b)) {
		const bKeys = Object.keys(b);
		const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
		const newObj = {
			...a,
			...b
		};
		if (Object.prototype.hasOwnProperty.call(newObj, "__proto__")) delete newObj.__proto__;
		for (const key of sharedKeys) {
			if (key === "__proto__") continue;
			const sharedValue = mergeValues(a[key], b[key]);
			if (!sharedValue.valid) return {
				valid: false,
				mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
			};
			newObj[key] = sharedValue.data;
		}
		return {
			valid: true,
			data: newObj
		};
	}
	if (Array.isArray(a) && Array.isArray(b)) {
		if (a.length !== b.length) return {
			valid: false,
			mergeErrorPath: []
		};
		const newArray = [];
		for (let index = 0; index < a.length; index++) {
			const itemA = a[index];
			const itemB = b[index];
			const sharedValue = mergeValues(itemA, itemB);
			if (!sharedValue.valid) return {
				valid: false,
				mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
			};
			newArray.push(sharedValue.data);
		}
		return {
			valid: true,
			data: newArray
		};
	}
	return {
		valid: false,
		mergeErrorPath: []
	};
}
function handleIntersectionResults(result, left, right) {
	const unrecKeys = /* @__PURE__ */ new Map();
	let unrecIssue;
	const keyIssues = /* @__PURE__ */ new Map();
	const collect = (iss, side) => {
		let keys;
		if (iss.code === "unrecognized_keys" && !iss.path?.length) {
			unrecIssue ?? (unrecIssue = iss);
			keys = iss.keys;
		} else if (iss.code === "invalid_key" && iss.origin === "record" && iss.path?.length === 1) {
			const k = String(iss.path[0]);
			if (!keyIssues.has(k)) keyIssues.set(k, iss);
			keys = [k];
		} else return false;
		for (const k of keys) {
			if (!unrecKeys.has(k)) unrecKeys.set(k, {});
			unrecKeys.get(k)[side] = true;
		}
		return true;
	};
	for (const iss of left.issues) if (!collect(iss, "l")) result.issues.push(iss);
	for (const iss of right.issues) if (!collect(iss, "r")) result.issues.push(iss);
	const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
	if (bothKeys.length) {
		const aggregated = unrecIssue ? bothKeys.filter((k) => unrecIssue.keys.includes(k)) : [];
		if (aggregated.length) result.issues.push({
			...unrecIssue,
			keys: aggregated
		});
		for (const k of bothKeys) if (!aggregated.includes(k) && keyIssues.has(k)) result.issues.push(keyIssues.get(k));
	}
	const merged = mergeValues(left.value, right.value);
	if (!merged.valid) {
		if (aborted(result)) return result;
		throw new Error(`Unmergable intersection. Error path: ${JSON.stringify(merged.mergeErrorPath)}`);
	}
	result.value = merged.data;
	return result;
}
var $ZodRecord = /*@__PURE__*/ $constructor("$ZodRecord", (inst, def) => {
	$ZodType.init(inst, def);
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		if (!isPlainObject(input)) {
			payload.issues.push({
				expected: "record",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		const proms = [];
		const values = def.keyType._zod.values;
		if (values && !def.partial) {
			payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
			const recordKeys = /* @__PURE__ */ new Set();
			for (const key of values) if (typeof key === "string" || typeof key === "number" || typeof key === "symbol") {
				recordKeys.add(typeof key === "number" ? key.toString() : key);
				if (key === "__proto__") continue;
				const keyResult = def.keyType._zod.run({
					value: key,
					issues: []
				}, ctx);
				if (keyResult instanceof Promise) throw new Error("Async schemas not supported in object keys currently");
				if (keyResult.issues.length) {
					payload.issues.push({
						code: "invalid_key",
						origin: "record",
						issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
						input: key,
						path: [key],
						inst
					});
					continue;
				}
				const outKey = keyResult.value;
				if (outKey === "__proto__") continue;
				const result = def.valueType._zod.run({
					value: input[key],
					issues: []
				}, ctx);
				if (result instanceof Promise) proms.push(result.then((result) => {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}));
				else {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}
			}
			let unrecognized;
			for (const key in input) if (!recordKeys.has(key)) {
				if (def.mode === "loose") {
					if (key === "__proto__") continue;
					payload.value[key] = input[key];
				} else {
					unrecognized = unrecognized ?? [];
					unrecognized.push(key);
				}
			}
			if (unrecognized && unrecognized.length > 0) payload.issues.push({
				code: "unrecognized_keys",
				input,
				inst,
				keys: unrecognized,
				continue: true
			});
		} else {
			payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
			let unrecognized;
			for (const key of Reflect.ownKeys(input)) {
				if (key === "__proto__") continue;
				if (!Object.prototype.propertyIsEnumerable.call(input, key)) continue;
				let keyResult = def.keyType._zod.run({
					value: key,
					issues: []
				}, ctx);
				if (keyResult instanceof Promise) throw new Error("Async schemas not supported in object keys currently");
				if (typeof key === "string" && number$1.test(key) && keyResult.issues.length) {
					const retryResult = def.keyType._zod.run({
						value: Number(key),
						issues: []
					}, ctx);
					if (retryResult instanceof Promise) throw new Error("Async schemas not supported in object keys currently");
					if (retryResult.issues.length === 0) keyResult = retryResult;
				}
				if (keyResult.issues.length) {
					if (def.mode === "loose") payload.value[key] = input[key];
					else if (values) {
						unrecognized = unrecognized ?? [];
						unrecognized.push(key);
					} else payload.issues.push({
						code: "invalid_key",
						origin: "record",
						issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
						input: key,
						path: [key],
						inst
					});
					continue;
				}
				const outKey = keyResult.value;
				if (outKey === "__proto__") continue;
				const result = def.valueType._zod.run({
					value: input[key],
					issues: []
				}, ctx);
				if (result instanceof Promise) proms.push(result.then((result) => {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}));
				else {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}
			}
			if (unrecognized && unrecognized.length > 0) payload.issues.push({
				code: "unrecognized_keys",
				input,
				inst,
				keys: unrecognized,
				continue: true
			});
		}
		if (proms.length) return Promise.all(proms).then(() => payload);
		return payload;
	};
});
var $ZodEnum = /*@__PURE__*/ $constructor("$ZodEnum", (inst, def) => {
	$ZodType.init(inst, def);
	const values = getEnumValues(def.entries);
	const valuesSet = new Set(values);
	inst._zod.values = valuesSet;
	defineLazyInternal(inst, "pattern", (zod) => {
		const patternValues = getEnumValues(zod.def.entries).filter((k) => propertyKeyTypes.has(typeof k));
		return new RegExp(patternValues.length ? `^(${patternValues.map((o) => escapeRegex(o.toString())).join("|")})$` : "^[^\\s\\S]$");
	});
	inst._zod.parse = (payload, _ctx) => {
		const input = payload.value;
		if (valuesSet.has(input)) return payload;
		payload.issues.push({
			code: "invalid_value",
			values,
			input,
			inst
		});
		return payload;
	};
});
var $ZodTransform = /*@__PURE__*/ $constructor("$ZodTransform", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "optional";
	globalConfig.memoizer?.guard(inst);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") throw new $ZodEncodeError(inst.constructor.name);
		const _out = def.transform(payload.value, payload);
		if (ctx.async) return (_out instanceof Promise ? _out : Promise.resolve(_out)).then((output) => {
			payload.value = output;
			return payload;
		});
		if (_out instanceof Promise) throw new $ZodAsyncError();
		payload.value = _out;
		return payload;
	};
});
function handleOptionalResult(payload, result) {
	payload.value = result.issues.length ? void 0 : result.value;
	return payload;
}
var $ZodOptional = /*@__PURE__*/ $constructor("$ZodOptional", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
	inst._zod.optout = "optional";
	defineLazyInternal(inst, "values", (zod) => {
		const values = zod.def.innerType._zod.values;
		return values ? /* @__PURE__ */ new Set([...values, void 0]) : void 0;
	});
	defineLazyInternal(inst, "pattern", (zod) => {
		const pattern = zod.def.innerType._zod.pattern;
		return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		if (payload.value === void 0) {
			if (def.innerType._zod.optin !== "defaulted") return payload;
			const result = def.innerType._zod.run({
				value: payload.value,
				issues: []
			}, ctx);
			if (result instanceof Promise) return result.then((result) => handleOptionalResult(payload, result));
			return handleOptionalResult(payload, result);
		}
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodExactOptional = /*@__PURE__*/ $constructor("$ZodExactOptional", (inst, def) => {
	$ZodOptional.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	defineLazyInternal(inst, "pattern", (zod) => zod.def.innerType._zod.pattern);
	inst._zod.parse = (payload, ctx) => {
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodNullable = /*@__PURE__*/ $constructor("$ZodNullable", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
	defineLazyInternal(inst, "pattern", (zod) => {
		const pattern = zod.def.innerType._zod.pattern;
		return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : void 0;
	});
	defineLazyInternal(inst, "values", (zod) => {
		return zod.def.innerType._zod.values ? /* @__PURE__ */ new Set([...zod.def.innerType._zod.values, null]) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		if (payload.value === null) return payload;
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodDefault = /*@__PURE__*/ $constructor("$ZodDefault", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "defaulted";
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		if (payload.value === void 0) {
			payload.value = def.defaultValue;
			/**
			* $ZodDefault returns the default value immediately in forward direction.
			* It doesn't pass the default value into the validator ("prefault"). There's no reason to pass the default value through validation. The validity of the default is enforced by TypeScript statically. Otherwise, it's the responsibility of the user to ensure the default is valid. In the case of pipes with divergent in/out types, you can specify the default on the `in` schema of your ZodPipe to set a "prefault" for the pipe.   */
			return payload;
		}
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then((result) => handleDefaultResult(result, def));
		return handleDefaultResult(result, def);
	};
});
function handleDefaultResult(payload, def) {
	if (payload.value === void 0) payload.value = def.defaultValue;
	return payload;
}
var $ZodPrefault = /*@__PURE__*/ $constructor("$ZodPrefault", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "defaulted";
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		if (payload.value === void 0) payload.value = def.defaultValue;
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodNonOptional = /*@__PURE__*/ $constructor("$ZodNonOptional", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => {
		const v = zod.def.innerType._zod.values;
		return v ? new Set([...v].filter((x) => x !== void 0)) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then((result) => handleNonOptionalResult(result, inst));
		return handleNonOptionalResult(result, inst);
	};
});
function handleNonOptionalResult(payload, inst) {
	if (!payload.issues.length && payload.value === void 0) payload.issues.push({
		code: "invalid_type",
		expected: "nonoptional",
		input: payload.value,
		inst
	});
	return payload;
}
function handleCatchResult(payload, result, def, ctx) {
	if (!result.issues.length) {
		payload.value = result.value;
		if (result.memo) payload.memo = true;
		return payload;
	}
	payload.value = def.catchValue({
		...result,
		value: payload.value,
		error: { issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config())) },
		input: payload.value
	});
	return payload;
}
var $ZodCatch = /*@__PURE__*/ $constructor("$ZodCatch", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		const result = def.innerType._zod.run({
			value: payload.value,
			issues: []
		}, ctx);
		if (result instanceof Promise) return result.then((result) => handleCatchResult(payload, result, def, ctx));
		return handleCatchResult(payload, result, def, ctx);
	};
});
var $ZodPipe = /*@__PURE__*/ $constructor("$ZodPipe", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => zod.def.in._zod.values);
	defineLazyInternal(inst, "optin", (zod) => zod.def.in._zod.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.out._zod.optout);
	defineLazyInternal(inst, "propValues", (zod) => zod.def.in._zod.propValues);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") {
			const right = def.out._zod.run(payload, ctx);
			if (right instanceof Promise) return right.then((right) => handlePipeResult(right, def.in, ctx));
			return handlePipeResult(right, def.in, ctx);
		}
		const left = def.in._zod.run(payload, ctx);
		if (left instanceof Promise) return left.then((left) => handlePipeResult(left, def.out, ctx));
		return handlePipeResult(left, def.out, ctx);
	};
});
function handlePipeResult(left, next, ctx) {
	if (left.issues.some((iss) => iss.code !== "unrecognized_keys")) {
		left.aborted = true;
		return left;
	}
	return next._zod.run({
		value: left.value,
		issues: left.issues
	}, ctx);
}
var $ZodReadonly = /*@__PURE__*/ $constructor("$ZodReadonly", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "propValues", (zod) => zod.def.innerType._zod.propValues);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType?._zod?.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType?._zod?.optout);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then(handleReadonlyResult);
		return handleReadonlyResult(result);
	};
});
function handleReadonlyResult(payload) {
	if (!payload.memo) payload.value = Object.freeze(payload.value);
	return payload;
}
var $ZodLazy = /*@__PURE__*/ $constructor("$ZodLazy", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazy(inst._zod, "innerType", () => {
		const d = def;
		if (!d._cachedInner) d._cachedInner = def.getter();
		return d._cachedInner;
	});
	defineLazyInternal(inst, "pattern", (zod) => zod.innerType?._zod?.pattern);
	defineLazyInternal(inst, "propValues", (zod) => zod.innerType?._zod?.propValues);
	defineLazyInternal(inst, "optin", (zod) => zod.innerType?._zod?.optin ?? void 0);
	defineLazyInternal(inst, "optout", (zod) => zod.innerType?._zod?.optout ?? void 0);
	inst._zod.parse = (payload, ctx) => {
		return inst._zod.innerType._zod.run(payload, ctx);
	};
});
var $ZodCustom = /*@__PURE__*/ $constructor("$ZodCustom", (inst, def) => {
	$ZodCheck.init(inst, def);
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, _) => {
		return payload;
	};
	inst._zod.check = (payload) => {
		const input = payload.value;
		const r = def.fn(input);
		if (r instanceof Promise) return r.then((r) => handleRefineResult(r, payload, input, inst));
		handleRefineResult(r, payload, input, inst);
	};
});
function handleRefineResult(result, payload, input, inst) {
	if (!result) {
		const _iss = {
			code: "custom",
			input,
			inst,
			path: [...inst._zod.def.path ?? []],
			continue: !inst._zod.def.abort
		};
		if (inst._zod.def.params) _iss.params = inst._zod.def.params;
		payload.issues.push(issue(_iss));
	}
}
// node_modules/zod/v4/core/memoizer.js
var $ZodCyclicError = class extends Error {
	constructor() {
		super(`Cannot parse a reference cycle that closes through a transform`);
		this.name = "ZodCyclicError";
	}
};
/** Keyed off the context object every schema in one parse call already shares. */
var STATE = "~memo";
var NO_ISSUES = [];
function isRef(value) {
	return value !== null && typeof value === "object";
}
function cloneIssues(issues) {
	return issues.map((iss) => iss.path ? {
		...iss,
		path: iss.path.slice()
	} : { ...iss });
}
var recursive = /*@__PURE__*/ new WeakMap();
/** What the walk established, in order of certainty: ordered so the strongest answer among children wins. */
var NONE = 0;
var ASSUMED = 1;
var PROVEN = 2;
/** Whether this schema's subtree contains a cycle, so one parse can re-enter it. */
function isRecursive(inst, stack, resolve) {
	const cached = recursive.get(inst);
	if (cached !== void 0) return cached ? PROVEN : NONE;
	if (stack.has(inst)) return PROVEN;
	stack.add(inst);
	let result = NONE;
	const check = (child) => {
		if (result !== PROVEN && child?._zod) {
			const answer = isRecursive(child, stack, resolve);
			if (answer > result) result = answer;
		}
	};
	const shape = (sh, spread) => {
		let answer = NONE;
		for (const key of Reflect.ownKeys(sh)) {
			const desc = Object.getOwnPropertyDescriptor(sh, key);
			if (spread && !desc.enumerable) continue;
			const child = desc.get ? ASSUMED : desc.value?._zod ? isRecursive(desc.value, stack, resolve) : NONE;
			if (child > answer) answer = child;
		}
		return answer;
	};
	const merge = (answer) => {
		if (answer > result) result = answer;
	};
	const def = inst._zod.def;
	switch (def.type) {
		case "object": {
			const raw = rawShape(def);
			merge(raw ? shape(raw, true) : ASSUMED);
			check(def.catchall);
			break;
		}
		case "array":
			check(def.element);
			break;
		case "tuple":
			for (const el of def.items) check(el);
			check(def.rest);
			break;
		case "record":
		case "map":
			check(def.keyType);
			check(def.valueType);
			break;
		case "set":
			check(def.valueType);
			break;
		case "union":
			for (const el of def.options) check(el);
			break;
		case "intersection":
			check(def.left);
			check(def.right);
			break;
		case "optional":
		case "nullable":
		case "default":
		case "prefault":
		case "catch":
		case "readonly":
		case "nonoptional":
		case "promise":
		case "success":
			check(def.innerType);
			break;
		case "pipe":
			check(def.in);
			check(def.out);
			break;
		case "function":
			check(def.input);
			check(def.output);
			break;
		case "lazy": {
			const inner = def._cachedInner ?? (resolve ? inst._zod.innerType : void 0);
			merge(inner ? isRecursive(inner, stack, false) : ASSUMED);
			break;
		}
		case "template_literal":
		case "string":
		case "number":
		case "int":
		case "boolean":
		case "bigint":
		case "symbol":
		case "undefined":
		case "null":
		case "void":
		case "never":
		case "any":
		case "unknown":
		case "date":
		case "nan":
		case "enum":
		case "literal":
		case "file":
		case "transform":
		case "custom": break;
		default: for (const key in def) {
			const desc = Object.getOwnPropertyDescriptor(def, key);
			if (!desc || desc.get) continue;
			const value = desc.value;
			if (!value || typeof value !== "object") continue;
			if (value._zod) check(value);
			else if (Array.isArray(value)) for (const el of value) check(el);
		}
	}
	stack.delete(inst);
	return settle(inst, result);
}
/** An assumed answer must not outlive the resolution that settles it, so only a certain one is cached. */
function settle(inst, answer) {
	if (answer !== ASSUMED) recursive.set(inst, answer === PROVEN);
	return answer;
}
function bucketFor(state, inst) {
	let bucket = state.buckets.get(inst);
	if (!bucket) {
		bucket = /* @__PURE__ */ new WeakMap();
		state.buckets.set(inst, bucket);
	}
	return bucket;
}
var handoff;
var open = [];
var memo = {
	alloc(_inst, payload, empty) {
		const bucket = handoff;
		if (!bucket) return empty;
		handoff = void 0;
		const entry = {
			value: empty,
			issues: null
		};
		bucket.set(payload.value, entry);
		open.push(entry);
		return empty;
	},
	guard(inst) {
		var _a;
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred.push(() => {
			const base = inst._zod.parse;
			const wrapped = (payload, ctx) => {
				if (ctx.direction !== "backward" && isBackEdge(ctx, payload.value)) throw new $ZodCyclicError();
				return base(payload, ctx);
			};
			inst._zod.parse = wrapped;
			if (inst._zod.run === base) inst._zod.run = wrapped;
		});
	},
	attach(inst) {
		var _a;
		let isRecursiveInst;
		let rechecked = false;
		let lastCtx;
		let lastBucket;
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred.push(() => {
			const base = inst._zod.parse;
			const wrapped = (payload, ctx) => {
				if (isRecursiveInst === void 0) {
					const walked = isRecursive(inst, /* @__PURE__ */ new Set(), false);
					if (walked === NONE) {
						inst._zod.parse = base;
						if (inst._zod.run === wrapped) inst._zod.run = base;
						return base(payload, ctx);
					}
					if (walked === PROVEN || rechecked) isRecursiveInst = true;
					else rechecked = true;
				}
				const input = payload.value;
				if (!isRef(input)) return base(payload, ctx);
				let state = ctx[STATE];
				if (!state) {
					state = {
						buckets: /* @__PURE__ */ new WeakMap(),
						backEdges: void 0
					};
					ctx[STATE] = state;
				}
				let bucket;
				if (lastCtx === ctx) bucket = lastBucket;
				else {
					bucket = bucketFor(state, inst);
					lastCtx = ctx;
					lastBucket = bucket;
				}
				const hit = bucket.get(input);
				if (hit) {
					payload.value = hit.value;
					if (hit.issues) {
						if (hit.issues.length) payload.issues.push(...cloneIssues(hit.issues));
					} else {
						payload.memo = true;
						state.backEdges ?? (state.backEdges = /* @__PURE__ */ new WeakSet());
						state.backEdges.add(hit.value);
					}
					return payload;
				}
				handoff = bucket;
				const depth = open.length;
				const result = base(payload, ctx);
				handoff = void 0;
				const entry = open.length > depth ? open.pop() : void 0;
				if (result instanceof Promise) return result.then((r) => {
					if (entry) entry.issues = r.issues.length ? cloneIssues(r.issues) : NO_ISSUES;
					return r;
				});
				if (entry) entry.issues = result.issues.length ? cloneIssues(result.issues) : NO_ISSUES;
				return result;
			};
			inst._zod.parse = wrapped;
			if (inst._zod.run === base) inst._zod.run = wrapped;
		});
	}
};
/** The memoizer that gives containers cycle support. `zod` installs it by default; `zod/mini` opts in with `config({ memoizer: memoizer() })`. */
function memoizer() {
	return memo;
}
/** Whether this value is a node a back-edge resolved to before it finished. */
function isBackEdge(ctx, value) {
	const backEdges = ctx[STATE]?.backEdges;
	return backEdges !== void 0 && isRef(value) && backEdges.has(value);
}
// node_modules/zod/v4/locales/en.js
var error = () => {
	const Sizable = {
		string: {
			unit: "characters",
			verb: "to have"
		},
		file: {
			unit: "bytes",
			verb: "to have"
		},
		array: {
			unit: "items",
			verb: "to have"
		},
		set: {
			unit: "items",
			verb: "to have"
		},
		map: {
			unit: "entries",
			verb: "to have"
		}
	};
	function getSizing(origin) {
		return Sizable[origin] ?? null;
	}
	const FormatDictionary = {
		regex: "input",
		email: "email address",
		url: "URL",
		emoji: "emoji",
		uuid: "UUID",
		uuidv4: "UUIDv4",
		uuidv6: "UUIDv6",
		nanoid: "nanoid",
		guid: "GUID",
		cuid: "cuid",
		cuid2: "cuid2",
		ulid: "ULID",
		xid: "XID",
		ksuid: "KSUID",
		datetime: "ISO datetime",
		date: "ISO date",
		time: "ISO time",
		duration: "ISO duration",
		ipv4: "IPv4 address",
		ipv6: "IPv6 address",
		mac: "MAC address",
		cidrv4: "IPv4 range",
		cidrv6: "IPv6 range",
		base64: "base64-encoded string",
		base64url: "base64url-encoded string",
		json_string: "JSON string",
		e164: "E.164 number",
		currency_code: "currency code",
		credit_card: "credit card number",
		iban: "IBAN",
		jwt: "JWT",
		template_literal: "input"
	};
	const TypeDictionary = { nan: "NaN" };
	function getTypeName(type, input) {
		if (type === "number" && typeof input === "number" && !Number.isFinite(input)) return String(input);
		return TypeDictionary[type] ?? type;
	}
	return (issue) => {
		switch (issue.code) {
			case "invalid_type": return `Invalid input: expected ${getTypeName(issue.expected)}, received ${getTypeName(parsedType(issue.input), issue.input)}`;
			case "invalid_value":
				if (issue.values.length === 1) return `Invalid input: expected ${stringifyPrimitive(issue.values[0])}`;
				return `Invalid option: expected one of ${joinValues(issue.values, "|")}`;
			case "too_big": {
				const adj = issue.exact ? "exactly " : issue.inclusive ? "<=" : "<";
				const sizing = getSizing(issue.origin);
				if (sizing) return `Too big: expected ${issue.origin ?? "value"} to have ${adj}${issue.maximum.toString()} ${sizing.unit ?? "elements"}`;
				return `Too big: expected ${issue.origin ?? "value"} to be ${adj}${issue.maximum.toString()}`;
			}
			case "too_small": {
				const adj = issue.exact ? "exactly " : issue.inclusive ? ">=" : ">";
				const sizing = getSizing(issue.origin);
				if (sizing) return `Too small: expected ${issue.origin} to have ${adj}${issue.minimum.toString()} ${sizing.unit}`;
				return `Too small: expected ${issue.origin} to be ${adj}${issue.minimum.toString()}`;
			}
			case "invalid_format": {
				const _issue = issue;
				if (_issue.format === "starts_with") return `Invalid string: must start with "${_issue.prefix}"`;
				if (_issue.format === "ends_with") return `Invalid string: must end with "${_issue.suffix}"`;
				if (_issue.format === "includes") return `Invalid string: must include "${_issue.includes}"`;
				if (_issue.format === "regex") return `Invalid string: must match pattern ${_issue.pattern}`;
				return `Invalid ${FormatDictionary[_issue.format] ?? issue.format}`;
			}
			case "not_multiple_of": return `Invalid number: must be a multiple of ${issue.divisor}`;
			case "unrecognized_keys": return `Unrecognized key${issue.keys.length > 1 ? "s" : ""}: ${joinValues(issue.keys, ", ")}`;
			case "invalid_key": return `Invalid key in ${issue.origin}`;
			case "invalid_union":
				if (issue.options && Array.isArray(issue.options) && issue.options.length > 0) return `Invalid discriminator value. Expected ${issue.options.map((o) => `'${o}'`).join(" | ")}`;
				if (issue.inclusive === false) return "Invalid input: more than one option matched";
				return "Invalid input";
			case "invalid_element": return `Invalid value in ${issue.origin}`;
			default: return `Invalid input`;
		}
	};
};
function en_default() {
	return { localeError: error() };
}
// node_modules/zod/v4/core/registries.js
var _a;
var $ZodRegistry = class {
	constructor() {
		this._map = /* @__PURE__ */ new WeakMap();
		this._idmap = /* @__PURE__ */ new Map();
	}
	add(schema, ..._meta) {
		const meta = _meta[0];
		this._map.set(schema, meta);
		if (meta && typeof meta === "object" && "id" in meta) this._idmap.set(meta.id, schema);
		return this;
	}
	clear() {
		this._map = /* @__PURE__ */ new WeakMap();
		this._idmap = /* @__PURE__ */ new Map();
		return this;
	}
	remove(schema) {
		const meta = this._map.get(schema);
		if (meta && typeof meta === "object" && "id" in meta) this._idmap.delete(meta.id);
		this._map.delete(schema);
		return this;
	}
	get(schema) {
		const p = schema._zod.parent;
		if (p) {
			const pm = { ...this.get(p) ?? {} };
			delete pm.id;
			const f = {
				...pm,
				...this._map.get(schema)
			};
			return Object.keys(f).length ? f : void 0;
		}
		return this._map.get(schema);
	}
	has(schema) {
		return this._map.has(schema);
	}
};
function registry() {
	return new $ZodRegistry();
}
(_a = globalThis).__zod_globalRegistry ?? (_a.__zod_globalRegistry = registry());
var globalRegistry = globalThis.__zod_globalRegistry;
// node_modules/zod/v4/core/api.js
function snapshotChecks(def) {
	if (def.checks) def.checks = [...def.checks];
	return def;
}
// @__NO_SIDE_EFFECTS__
function _string(Class, params) {
	return new Class(snapshotChecks({
		type: "string",
		...normalizeParams(params)
	}));
}
// @__NO_SIDE_EFFECTS__
function _email(Class, params) {
	return new Class({
		type: "string",
		format: "email",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _guid(Class, params) {
	return new Class({
		type: "string",
		format: "guid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuid(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv4(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v4",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv6(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v6",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv7(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v7",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _url(Class, params) {
	return new Class({
		type: "string",
		format: "url",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _emoji(Class, params) {
	return new Class({
		type: "string",
		format: "emoji",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _nanoid(Class, params) {
	return new Class({
		type: "string",
		format: "nanoid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link _cuid2} instead.
* See https://github.com/paralleldrive/cuid.
*/
// @__NO_SIDE_EFFECTS__
function _cuid(Class, params) {
	return new Class({
		type: "string",
		format: "cuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cuid2(Class, params) {
	return new Class({
		type: "string",
		format: "cuid2",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ulid(Class, params) {
	return new Class({
		type: "string",
		format: "ulid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _xid(Class, params) {
	return new Class({
		type: "string",
		format: "xid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ksuid(Class, params) {
	return new Class({
		type: "string",
		format: "ksuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ipv4(Class, params) {
	return new Class({
		type: "string",
		format: "ipv4",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ipv6(Class, params) {
	return new Class({
		type: "string",
		format: "ipv6",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cidrv4(Class, params) {
	return new Class({
		type: "string",
		format: "cidrv4",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cidrv6(Class, params) {
	return new Class({
		type: "string",
		format: "cidrv6",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _base64(Class, params) {
	return new Class({
		type: "string",
		format: "base64",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _base64url(Class, params) {
	return new Class({
		type: "string",
		format: "base64url",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _e164(Class, params) {
	return new Class({
		type: "string",
		format: "e164",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _jwt(Class, params) {
	return new Class({
		type: "string",
		format: "jwt",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDateTime(Class, params) {
	return new Class({
		type: "string",
		format: "datetime",
		check: "string_format",
		offset: false,
		local: false,
		precision: null,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDate(Class, params) {
	return new Class({
		type: "string",
		format: "date",
		check: "string_format",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoTime(Class, params) {
	return new Class({
		type: "string",
		format: "time",
		check: "string_format",
		precision: null,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDuration(Class, params) {
	return new Class({
		type: "string",
		format: "duration",
		check: "string_format",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _number(Class, params) {
	return new Class(snapshotChecks({
		type: "number",
		checks: [],
		...normalizeParams(params)
	}));
}
// @__NO_SIDE_EFFECTS__
function _int(Class, params) {
	return new Class({
		type: "number",
		check: "number_format",
		abort: false,
		format: "safeint",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _boolean(Class, params) {
	return new Class({
		type: "boolean",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _unknown(Class) {
	return new Class({ type: "unknown" });
}
// @__NO_SIDE_EFFECTS__
function _never(Class, params) {
	return new Class({
		type: "never",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _lt(value, params) {
	return new $ZodCheckLessThan({
		check: "less_than",
		...normalizeParams(params),
		value,
		inclusive: false
	});
}
// @__NO_SIDE_EFFECTS__
function _lte(value, params) {
	return new $ZodCheckLessThan({
		check: "less_than",
		...normalizeParams(params),
		value,
		inclusive: true
	});
}
// @__NO_SIDE_EFFECTS__
function _gt(value, params) {
	return new $ZodCheckGreaterThan({
		check: "greater_than",
		...normalizeParams(params),
		value,
		inclusive: false
	});
}
// @__NO_SIDE_EFFECTS__
function _gte(value, params) {
	return new $ZodCheckGreaterThan({
		check: "greater_than",
		...normalizeParams(params),
		value,
		inclusive: true
	});
}
// @__NO_SIDE_EFFECTS__
function _multipleOf(value, params) {
	return new $ZodCheckMultipleOf({
		check: "multiple_of",
		...normalizeParams(params),
		value
	});
}
// @__NO_SIDE_EFFECTS__
function _maxLength(maximum, params) {
	return new $ZodCheckMaxLength({
		check: "max_length",
		...normalizeParams(params),
		maximum
	});
}
// @__NO_SIDE_EFFECTS__
function _minLength(minimum, params) {
	return new $ZodCheckMinLength({
		check: "min_length",
		...normalizeParams(params),
		minimum
	});
}
// @__NO_SIDE_EFFECTS__
function _length(length, params) {
	return new $ZodCheckLengthEquals({
		check: "length_equals",
		...normalizeParams(params),
		length
	});
}
// @__NO_SIDE_EFFECTS__
function _regex(pattern, params) {
	return new $ZodCheckRegex({
		check: "string_format",
		format: "regex",
		...normalizeParams(params),
		pattern
	});
}
// @__NO_SIDE_EFFECTS__
function _lowercase(params) {
	return new $ZodCheckLowerCase({
		check: "string_format",
		format: "lowercase",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uppercase(params) {
	return new $ZodCheckUpperCase({
		check: "string_format",
		format: "uppercase",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _includes(includes, params) {
	return new $ZodCheckIncludes({
		check: "string_format",
		format: "includes",
		...normalizeParams(params),
		includes
	});
}
// @__NO_SIDE_EFFECTS__
function _startsWith(prefix, params) {
	return new $ZodCheckStartsWith({
		check: "string_format",
		format: "starts_with",
		...normalizeParams(params),
		prefix
	});
}
// @__NO_SIDE_EFFECTS__
function _endsWith(suffix, params) {
	return new $ZodCheckEndsWith({
		check: "string_format",
		format: "ends_with",
		...normalizeParams(params),
		suffix
	});
}
// @__NO_SIDE_EFFECTS__
function _overwrite(tx) {
	return new $ZodCheckOverwrite({
		check: "overwrite",
		tx
	});
}
// @__NO_SIDE_EFFECTS__
function _normalize(form) {
	return /* @__PURE__ */ _overwrite((input) => input.normalize(form));
}
// @__NO_SIDE_EFFECTS__
function _trim() {
	return /* @__PURE__ */ _overwrite((input) => input.trim());
}
// @__NO_SIDE_EFFECTS__
function _toLowerCase() {
	return /* @__PURE__ */ _overwrite((input) => input.toLowerCase());
}
// @__NO_SIDE_EFFECTS__
function _toUpperCase() {
	return /* @__PURE__ */ _overwrite((input) => input.toUpperCase());
}
// @__NO_SIDE_EFFECTS__
function _slugify() {
	return /* @__PURE__ */ _overwrite((input) => slugify(input));
}
// @__NO_SIDE_EFFECTS__
function _array(Class, element, params) {
	return new Class({
		type: "array",
		element,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _refine(Class, fn, _params) {
	return new Class({
		type: "custom",
		check: "custom",
		fn,
		...normalizeParams(_params)
	});
}
// @__NO_SIDE_EFFECTS__
function _superRefine(fn, params) {
	const ch = /* @__PURE__ */ _check((payload) => {
		payload.addIssue = (issue$2) => {
			if (typeof issue$2 === "string") payload.issues.push(issue(issue$2, payload.value, ch._zod.def));
			else {
				const _issue = issue$2;
				if (_issue.fatal) _issue.continue = false;
				_issue.code ?? (_issue.code = "custom");
				if (!("input" in _issue)) _issue.input = payload.value;
				_issue.inst ?? (_issue.inst = ch);
				_issue.continue ?? (_issue.continue = !ch._zod.def.abort);
				payload.issues.push(issue(_issue));
			}
		};
		return fn(payload.value, payload);
	}, params);
	return ch;
}
// @__NO_SIDE_EFFECTS__
function _check(fn, params) {
	const ch = new $ZodCheck({
		check: "custom",
		...normalizeParams(params)
	});
	ch._zod.check = fn;
	return ch;
}
// node_modules/zod/v4/core/to-json-schema.js
function assignProps(target, ...sources) {
	for (const source of sources) for (const key of Reflect.ownKeys(source)) if (Object.prototype.propertyIsEnumerable.call(source, key)) assignProp(target, key, source[key]);
	return target;
}
function initializeContext(params) {
	let target = params?.target ?? "draft-2020-12";
	if (target === "draft-4") target = "draft-04";
	if (target === "draft-7") target = "draft-07";
	return {
		processors: params.processors ?? {},
		metadataRegistry: params?.metadata ?? globalRegistry,
		target,
		unrepresentable: params?.unrepresentable ?? "throw",
		override: params?.override ?? (() => {}),
		io: params?.io ?? "output",
		counter: 0,
		seen: /* @__PURE__ */ new Map(),
		sharedDefsExtractedFor: void 0,
		sharedEmitDoneFor: void 0,
		cycles: params?.cycles ?? "ref",
		reused: params?.reused ?? "inline",
		intersections: [],
		deferred: [],
		external: params?.external ?? void 0
	};
}
/**
* Applies the `unrepresentable` setting at a site that has no JSON Schema equivalent. Throws
* `message` unless the setting (or the handler's return value) says otherwise. Returns `true` if a
* custom JSON Schema was written into `json`, in which case the caller must not write its own.
*/
function handleUnrepresentable(schema, ctx, json, params, message) {
	const result = typeof ctx.unrepresentable === "function" ? ctx.unrepresentable({
		zodSchema: schema,
		path: params.path,
		message
	}) : ctx.unrepresentable;
	if (result === "any") return false;
	if (result === void 0 || result === "throw") throw new Error(message);
	Object.assign(json, result);
	return true;
}
function processSchema(schema, ctx, _params = {
	path: [],
	schemaPath: []
}) {
	var _a;
	const def = schema._zod.def;
	const seen = ctx.seen.get(schema);
	if (seen) {
		seen.count++;
		if (_params.schemaPath.includes(schema)) seen.cycle = _params.path;
		return seen.schema;
	}
	const result = {
		schema: {},
		count: 1,
		cycle: void 0,
		path: _params.path
	};
	ctx.seen.set(schema, result);
	ctx.sharedDefsExtractedFor = void 0;
	ctx.sharedEmitDoneFor = void 0;
	const overrideSchema = schema._zod.toJSONSchema?.();
	if (overrideSchema) result.schema = overrideSchema;
	else {
		const params = {
			..._params,
			schemaPath: [..._params.schemaPath, schema],
			path: _params.path
		};
		if (schema._zod.processJSONSchema) schema._zod.processJSONSchema(ctx, result.schema, params);
		else {
			const _json = result.schema;
			const processor = ctx.processors[def.type];
			if (!processor) throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
			processor(schema, ctx, _json, params);
		}
		const parent = schema._zod.parent;
		if (parent) {
			if (!result.ref) result.ref = parent;
			processSchema(parent, ctx, params);
			ctx.seen.get(parent).isParent = true;
		}
	}
	const meta = ctx.metadataRegistry.get(schema);
	if (meta) assignProps(result.schema, meta);
	if (ctx.io === "input" && isTransforming(schema)) {
		delete result.schema.examples;
		delete result.schema.default;
	}
	if (ctx.io === "input" && "_prefault" in result.schema) (_a = result.schema).default ?? (_a.default = result.schema._prefault);
	delete result.schema._prefault;
	return ctx.seen.get(schema).schema;
}
function encodeJSONPointerSegment(segment) {
	return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}
function extractDefs(ctx, schema) {
	const root = ctx.seen.get(schema);
	if (!root) throw new Error("Unprocessed schema. This is a bug in Zod.");
	if (ctx.external && ctx.sharedDefsExtractedFor === ctx.external) return;
	const idToSchema = /* @__PURE__ */ new Map();
	for (const entry of ctx.seen.entries()) {
		const id = ctx.metadataRegistry.get(entry[0])?.id;
		if (id) {
			const existing = idToSchema.get(id);
			if (existing && existing !== entry[0]) throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
			idToSchema.set(id, entry[0]);
		}
	}
	const makeURI = (entry) => {
		const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
		if (ctx.external) {
			const externalId = ctx.external.registry.get(entry[0])?.id;
			const uriGenerator = ctx.external.uri ?? ((id) => id);
			if (externalId) return { ref: uriGenerator(externalId) };
			const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
			entry[1].defId = id;
			return {
				defId: id,
				ref: `${uriGenerator("__shared")}#/${defsSegment}/${encodeJSONPointerSegment(id)}`
			};
		}
		const uriPrefix = `#`;
		const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
		if (entry[1] === root && !entry[1].schema.id) return { ref: uriPrefix };
		const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
		return {
			defId,
			ref: defUriPrefix + encodeJSONPointerSegment(defId)
		};
	};
	const extractToDef = (entry) => {
		if (entry[1].schema.$ref) return;
		const seen = entry[1];
		const { ref, defId } = makeURI(entry);
		seen.def = { ...seen.schema };
		if (defId) seen.defId = defId;
		const schema = seen.schema;
		for (const key in schema) delete schema[key];
		schema.$ref = ref;
	};
	if (ctx.cycles === "throw") for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (seen.cycle) throw new Error(`Cycle detected: #/${seen.cycle?.join("/")}/<root>

Set the \`cycles\` parameter to \`"ref"\` to resolve cyclical schemas with defs.`);
	}
	for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (schema === entry[0]) {
			extractToDef(entry);
			continue;
		}
		if (ctx.external) {
			const ext = ctx.external.registry.get(entry[0])?.id;
			if (schema !== entry[0] && ext) {
				extractToDef(entry);
				continue;
			}
		}
		if (ctx.metadataRegistry.get(entry[0])?.id) {
			extractToDef(entry);
			continue;
		}
		if (seen.cycle) {
			extractToDef(entry);
			continue;
		}
		if (seen.count > 1) {
			if (ctx.reused === "ref") extractToDef(entry);
		}
	}
	if (ctx.external) ctx.sharedDefsExtractedFor = ctx.external;
}
/** Rewrites `anyOf: [{type: "a"}, {type: "b"}]` to `type: ["a", "b"]`, which every JSON Schema draft treats as equivalent and most consumers render far better for the nullable case. Only branches that are a bare type assertion qualify — anything carrying a constraint, `$ref`, `const` or metadata is left alone. Runs after `flattenRef`, so a branch an override decorated or `$defs` extraction turned into a `$ref` is no longer bare and correctly stays in `anyOf`. `oneOf` is excluded: `integer` and `number` overlap, so "exactly one" and "at least one" are not the same there. OpenAPI 3.0 is excluded: its `type` must be a single string. */
function compactTypeUnion(schema) {
	const options = schema.anyOf;
	if (!Array.isArray(options) || options.length === 0 || schema.type !== void 0) return;
	const types = [];
	for (const option of options) {
		if (!option || typeof option !== "object") return;
		compactTypeUnion(option);
		const keys = Object.keys(option);
		if (keys.length !== 1 || keys[0] !== "type") return;
		const type = option.type;
		for (const member of Array.isArray(type) ? type : [type]) {
			if (typeof member !== "string") return;
			if (!types.includes(member)) types.push(member);
		}
	}
	delete schema.anyOf;
	schema.type = types.length === 1 ? types[0] : types;
}
/** Keywords `foldIntersection` knows how to combine. Anything else — `$ref`, `patternProperties`,
* an annotation like `description` — makes a member unfoldable, so a constraint this does not
* understand leaves the `allOf` alone instead of being silently dropped or misattributed. */
var FOLDABLE_KEYS = /* @__PURE__ */ new Set([
	"type",
	"properties",
	"required",
	"additionalProperties"
]);
var UNION_KEYS = ["oneOf", "anyOf"];
/** A member's constraint on a key it does not declare itself. A `catchall` states one; `false`, an absent `additionalProperties`, and the empty schema a loose object emits state nothing. */
function undeclaredConstraint(member) {
	const extra = member.additionalProperties;
	if (extra === void 0 || extra === false || typeof extra !== "object" || extra === null) return null;
	return Object.keys(extra).length ? extra : null;
}
/** Combines object members into the single object they describe together, or returns `null` if any of them carries a keyword outside {@link FOLDABLE_KEYS}. */
function foldObjects(members) {
	const objects = [];
	for (const member of members) {
		if (typeof member !== "object" || member.type !== "object") return null;
		for (const key in member) if (!FOLDABLE_KEYS.has(key)) return null;
		objects.push(member);
	}
	const properties = {};
	const required = /* @__PURE__ */ new Set();
	for (const object of objects) {
		for (const key in object.properties) {
			if (Object.prototype.hasOwnProperty.call(properties, key)) continue;
			const parts = [];
			for (const other of objects) {
				const part = other.properties?.[key] ?? undeclaredConstraint(other);
				if (part === null || part === void 0) continue;
				if (!parts.some((seen) => JSON.stringify(seen) === JSON.stringify(part))) parts.push(part);
			}
			assignProp(properties, key, parts.length === 1 ? parts[0] : foldObjects(parts) ?? { allOf: parts });
		}
		for (const key of object.required ?? []) required.add(key);
	}
	const folded = {
		type: "object",
		properties
	};
	if (required.size) folded.required = [...required];
	if (objects.every((object) => object.additionalProperties === false)) folded.additionalProperties = false;
	else {
		const constraints = [];
		for (const object of objects) {
			const constraint = undeclaredConstraint(object);
			if (constraint && !constraints.some((seen) => JSON.stringify(seen) === JSON.stringify(constraint))) constraints.push(constraint);
		}
		if (constraints.length === 1) folded.additionalProperties = constraints[0];
		else if (constraints.length > 1) folded.additionalProperties = { allOf: constraints };
	}
	return folded;
}
/** `additionalProperties` in an `allOf` member sees only that member's own `properties`, so two
* closed object members reject each other's keys and the schema validates nothing. Zod's parser
* pools the key sets instead — `handleIntersectionResults` reports a key as unrecognized only when
* *every* side rejects it — so the emitted schema has to pool them too, and folding the members
* into one object is the encoding that says so on every target.
*
* This runs from `finalize`, after `extractDefs`, which is what keeps it clear of the `$ref`
* machinery: a member extracted into `$defs` is already a `$ref` by now and declines to fold, so it
* keeps its reference and its own closedness rather than being inlined as a stale copy. */
function foldIntersection(json) {
	const allOf = json.allOf;
	if (!Array.isArray(allOf) || allOf.length < 2) return;
	for (const key of FOLDABLE_KEYS) if (key in json) return;
	const unions = allOf.filter((m) => UNION_KEYS.some((k) => Array.isArray(m[k])));
	let folded = null;
	if (!unions.length) folded = foldObjects(allOf);
	else {
		const union = unions[0];
		const keyword = UNION_KEYS.find((k) => Array.isArray(union[k]));
		if (Object.keys(union).length !== 1) return;
		const rest = allOf.filter((m) => m !== union);
		const branches = union[keyword].map((branch) => foldObjects([...rest, branch]));
		if (branches.some((b) => !b)) return;
		folded = { [keyword]: branches };
	}
	if (!folded) return;
	delete json.allOf;
	assignProps(json, folded);
}
function finalize(ctx, schema) {
	const root = ctx.seen.get(schema);
	if (!root) throw new Error("Unprocessed schema. This is a bug in Zod.");
	const flattenRef = (zodSchema) => {
		const seen = ctx.seen.get(zodSchema);
		if (seen.ref === null) return;
		const schema = seen.def ?? seen.schema;
		const _cached = { ...schema };
		const ref = seen.ref;
		seen.ref = null;
		if (ref) {
			flattenRef(ref);
			const refSeen = ctx.seen.get(ref);
			const refSchema = refSeen.schema;
			if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
				schema.allOf = schema.allOf ?? [];
				schema.allOf.push(refSchema);
			} else assignProps(schema, refSchema);
			assignProps(schema, _cached);
			if (zodSchema._zod.parent === ref) for (const key in schema) {
				if (key === "$ref" || key === "allOf") continue;
				if (!(key in _cached)) delete schema[key];
			}
			if (refSchema.$ref && refSeen.def) for (const key in schema) {
				if (key === "$ref" || key === "allOf") continue;
				if (key in refSeen.def && JSON.stringify(schema[key]) === JSON.stringify(refSeen.def[key])) delete schema[key];
			}
		}
		const parent = zodSchema._zod.parent;
		if (parent && parent !== ref) {
			flattenRef(parent);
			const parentSeen = ctx.seen.get(parent);
			if (parentSeen?.schema.$ref) {
				schema.$ref = parentSeen.schema.$ref;
				if (parentSeen.def) for (const key in schema) {
					if (key === "$ref" || key === "allOf") continue;
					if (key in parentSeen.def && JSON.stringify(schema[key]) === JSON.stringify(parentSeen.def[key])) delete schema[key];
				}
			}
		}
		ctx.override({
			zodSchema,
			jsonSchema: schema,
			path: seen.path ?? []
		});
	};
	if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) {
		for (const entry of [...ctx.seen.entries()].reverse()) flattenRef(entry[0]);
		if (ctx.target !== "openapi-3.0") for (const entry of ctx.seen.entries()) compactTypeUnion(entry[1].def ?? entry[1].schema);
		for (const rewrite of ctx.deferred) rewrite();
		if (ctx.intersections.length) {
			const carriers = /* @__PURE__ */ new Map();
			for (const seen of ctx.seen.values()) for (const json of [seen.schema, seen.def]) {
				const allOf = json?.allOf;
				if (!Array.isArray(allOf)) continue;
				const existing = carriers.get(allOf);
				if (existing) existing.push(json);
				else carriers.set(allOf, [json]);
			}
			for (const allOf of ctx.intersections) for (const json of carriers.get(allOf) ?? []) foldIntersection(json);
		}
	}
	const result = {};
	if (ctx.target === "draft-2020-12") result.$schema = "https://json-schema.org/draft/2020-12/schema";
	else if (ctx.target === "draft-07") result.$schema = "http://json-schema.org/draft-07/schema#";
	else if (ctx.target === "draft-04") result.$schema = "http://json-schema.org/draft-04/schema#";
	else if (ctx.target === "openapi-3.0") {}
	if (ctx.external?.uri) {
		const id = ctx.external.registry.get(schema)?.id;
		if (!id) throw new Error("Schema is missing an `id` property");
		result.$id = ctx.external.uri(id);
	}
	assignProps(result, root.defId ? root.schema : root.def ?? root.schema);
	const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
	if (rootMetaId !== void 0 && result.id === rootMetaId) delete result.id;
	const defs = ctx.external?.defs ?? {};
	if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (seen.def && seen.defId) {
			if (seen.def.id === seen.defId) delete seen.def.id;
			assignProp(defs, seen.defId, seen.def);
		}
	}
	if (ctx.external) ctx.sharedEmitDoneFor = ctx.external;
	if (ctx.external) {} else if (Object.keys(defs).length > 0) {
		if (ctx.target === "draft-2020-12") result.$defs = defs;
		else result.definitions = defs;
	}
	try {
		const finalized = JSON.parse(JSON.stringify(result));
		Object.defineProperty(finalized, "~standard", {
			value: {
				...schema["~standard"],
				jsonSchema: {
					input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
					output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
				}
			},
			enumerable: false,
			writable: false
		});
		return finalized;
	} catch (_err) {
		throw new Error("Error converting schema to JSON.");
	}
}
function isTransforming(_schema, _ctx) {
	const ctx = _ctx ?? { seen: /* @__PURE__ */ new Set() };
	if (ctx.seen.has(_schema)) return false;
	ctx.seen.add(_schema);
	const def = _schema._zod.def;
	if (def.type === "transform") return true;
	if (def.type === "array") return isTransforming(def.element, ctx);
	if (def.type === "set") return isTransforming(def.valueType, ctx);
	if (def.type === "lazy") return isTransforming(def.getter(), ctx);
	if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault" || def.type === "catch") return isTransforming(def.innerType, ctx);
	if (def.type === "intersection") return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
	if (def.type === "record" || def.type === "map") return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
	if (def.type === "pipe") {
		if (_schema._zod.traits.has("$ZodCodec")) return true;
		return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
	}
	if (def.type === "object") {
		for (const key in def.shape) if (isTransforming(def.shape[key], ctx)) return true;
		return false;
	}
	if (def.type === "union") {
		for (const option of def.options) if (isTransforming(option, ctx)) return true;
		return false;
	}
	if (def.type === "tuple") {
		for (const item of def.items) if (isTransforming(item, ctx)) return true;
		if (def.rest && isTransforming(def.rest, ctx)) return true;
		return false;
	}
	return false;
}
/**
* Creates a toJSONSchema method for a schema instance.
* This encapsulates the logic of initializing context, processing, extracting defs, and finalizing.
*/
var createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
	const ctx = initializeContext({
		...params,
		processors
	});
	processSchema(schema, ctx);
	extractDefs(ctx, schema);
	return finalize(ctx, schema);
};
var createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
	const { libraryOptions, target } = params ?? {};
	const ctx = initializeContext({
		...libraryOptions ?? {},
		target,
		io,
		processors
	});
	processSchema(schema, ctx);
	extractDefs(ctx, schema);
	return finalize(ctx, schema);
};
// node_modules/zod/v4/core/json-schema-processors.js
var narrowMin = (agg, key, value) => {
	if (agg[key] === void 0 || value > agg[key]) agg[key] = value;
};
var narrowMax = (agg, key, value) => {
	if (agg[key] === void 0 || value < agg[key]) agg[key] = value;
};
var narrowBoth = (agg, value) => {
	narrowMin(agg, "minimum", value);
	narrowMax(agg, "maximum", value);
};
var addDivisor = (agg, value) => {
	agg.multipleOf ?? (agg.multipleOf = []);
	if (!agg.multipleOf.includes(value)) agg.multipleOf.push(value);
};
var addPattern = (agg, pattern) => {
	agg.patterns ?? (agg.patterns = /* @__PURE__ */ new Set());
	agg.patterns.add(pattern);
};
var intersectMime = (agg, mime) => {
	agg.mime = agg.mime ? agg.mime.filter((m) => mime.includes(m)) : [...mime];
};
var setFormat = (agg, format) => {
	agg.format = format;
	if (format.includes("int")) agg.isInt = true;
};
var minContributor = (agg, def) => narrowMin(agg, "minimum", def.minimum);
var maxContributor = (agg, def) => narrowMax(agg, "maximum", def.maximum);
var formatContributor = (ranges) => (agg, def) => {
	setFormat(agg, def.format);
	const [minimum, maximum] = ranges[def.format];
	narrowMin(agg, "minimum", minimum);
	narrowMax(agg, "maximum", maximum);
};
var contributors = {
	greater_than: (agg, def) => narrowMin(agg, def.inclusive ? "minimum" : "exclusiveMinimum", def.value),
	less_than: (agg, def) => narrowMax(agg, def.inclusive ? "maximum" : "exclusiveMaximum", def.value),
	multiple_of: (agg, def) => addDivisor(agg, def.value),
	number_format: formatContributor(NUMBER_FORMAT_RANGES),
	bigint_format: formatContributor(BIGINT_FORMAT_RANGES),
	min_length: minContributor,
	max_length: maxContributor,
	length_equals: (agg, def) => narrowBoth(agg, def.length),
	min_size: minContributor,
	max_size: maxContributor,
	size_equals: (agg, def) => narrowBoth(agg, def.size),
	string_format: (agg, def) => {
		setFormat(agg, def.format);
		if (def.pattern) addPattern(agg, def.pattern);
		if (def.format === "base64" || def.format === "base64url") agg.contentEncoding = def.format;
		if (def.local || def.precision === -1) agg.laxFormat = true;
	},
	mime_type: (agg, def) => intersectMime(agg, def.mime)
};
function aggregateChecks(schema) {
	const agg = {};
	const def = schema._zod.def;
	const list = schema._zod.traits.has("$ZodCheck") ? [schema, ...def.checks ?? []] : def.checks ?? [];
	for (const ch of list) contributors[ch._zod.def.check]?.(agg, ch._zod.def);
	const bag = schema._zod.bag;
	if (bag.minimum !== void 0) narrowMin(agg, "minimum", bag.minimum);
	if (bag.exclusiveMinimum !== void 0) narrowMin(agg, "exclusiveMinimum", bag.exclusiveMinimum);
	if (bag.maximum !== void 0) narrowMax(agg, "maximum", bag.maximum);
	if (bag.exclusiveMaximum !== void 0) narrowMax(agg, "exclusiveMaximum", bag.exclusiveMaximum);
	if (bag.multipleOf !== void 0) addDivisor(agg, bag.multipleOf);
	if (bag.format !== void 0) {
		agg.format ?? (agg.format = bag.format);
		if (bag.format.includes("int")) agg.isInt = true;
	}
	if (bag.mime) intersectMime(agg, bag.mime);
	for (const pattern of bag.patterns ?? []) addPattern(agg, pattern);
	return agg;
}
var formatMap = {
	guid: "uuid",
	url: "uri",
	datetime: "date-time",
	json_string: "json-string",
	regex: ""
};
var exactPatterns = /* @__PURE__ */ new Map([[base64Charset, base64], [base64urlCharset, base64url]]);
var exactPattern = (p) => exactPatterns.get(p) ?? p;
var stringProcessor = (schema, ctx, _json, _params) => {
	const json = _json;
	json.type = "string";
	const { minimum, maximum, format, patterns, contentEncoding, laxFormat } = aggregateChecks(schema);
	if (typeof minimum === "number") json.minLength = minimum;
	if (typeof maximum === "number") json.maxLength = maximum;
	if (format) {
		json.format = formatMap[format] ?? format;
		if (json.format === "") delete json.format;
		if (format === "time" || laxFormat) delete json.format;
	}
	if (contentEncoding) json.contentEncoding = contentEncoding;
	if (patterns && patterns.size > 0) {
		const patternList = [...patterns].map(exactPattern);
		if (patternList.length === 1) json.pattern = patternList[0].source;
		else if (patternList.length > 1) json.allOf = [...patternList.map((regex) => ({
			...ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0" ? { type: "string" } : {},
			pattern: regex.source
		}))];
	}
};
var numberProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const { minimum, maximum, multipleOf, exclusiveMaximum, exclusiveMinimum, isInt } = aggregateChecks(schema);
	json.type = isInt ? "integer" : "number";
	const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
	const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
	const legacy = ctx.target === "draft-04" || ctx.target === "openapi-3.0";
	if (exMin) {
		if (legacy) {
			json.minimum = exclusiveMinimum;
			json.exclusiveMinimum = true;
		} else json.exclusiveMinimum = exclusiveMinimum;
	} else if (typeof minimum === "number") json.minimum = minimum;
	if (exMax) {
		if (legacy) {
			json.maximum = exclusiveMaximum;
			json.exclusiveMaximum = true;
		} else json.exclusiveMaximum = exclusiveMaximum;
	} else if (typeof maximum === "number") json.maximum = maximum;
	if (multipleOf) {
		const divisors = /* @__PURE__ */ new Set();
		for (const divisor of multipleOf) if (Number.isFinite(divisor) && divisor !== 0) divisors.add(Math.abs(divisor));
		else handleUnrepresentable(schema, ctx, json, params, `A multipleOf divisor of ${divisor} cannot be represented in JSON Schema`);
		const [first, ...rest] = divisors;
		if (first !== void 0) json.multipleOf = first;
		if (rest.length) json.allOf = [...json.allOf ?? [], ...rest.map((m) => ({ multipleOf: m }))];
	}
};
var booleanProcessor = (_schema, _ctx, json, _params) => {
	json.type = "boolean";
};
var neverProcessor = (_schema, _ctx, json, _params) => {
	json.not = {};
};
var enumProcessor = (schema, _ctx, json, _params) => {
	const def = schema._zod.def;
	const values = getEnumValues(def.entries);
	if (values.length === 0) {
		json.not = {};
		return;
	}
	if (values.every((v) => typeof v === "number")) json.type = "number";
	if (values.every((v) => typeof v === "string")) json.type = "string";
	json.enum = values;
};
var customProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Custom types cannot be represented in JSON Schema");
};
var transformProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Transforms cannot be represented in JSON Schema");
};
var arrayProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	const { minimum, maximum } = aggregateChecks(schema);
	if (typeof minimum === "number") json.minItems = minimum;
	if (typeof maximum === "number") json.maxItems = maximum;
	json.type = "array";
	json.items = processSchema(def.element, ctx, {
		...params,
		path: [...params.path, "items"]
	});
};
function inputOptin(schema) {
	const def = schema._zod.def;
	if (def.type === "pipe" && def.in._zod.traits.has("$ZodTransform")) return inputOptin(def.out);
	if (def.type === "catch") return inputOptin(def.innerType);
	return schema._zod.optin;
}
var objectProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	const shape = def.shape;
	if (Object.getOwnPropertySymbols(shape).length && handleUnrepresentable(schema, ctx, json, params, "Symbol keys cannot be represented in JSON Schema")) return;
	json.type = "object";
	json.properties = {};
	for (const key in shape) assignProp(json.properties, key, processSchema(shape[key], ctx, {
		...params,
		path: [
			...params.path,
			"properties",
			key
		]
	}));
	const requiredKeys = [];
	for (const key of Object.keys(shape)) {
		const field = def.shape[key];
		if (ctx.io === "input" ? inputOptin(field) === void 0 : field._zod.optout === void 0) requiredKeys.push(key);
	}
	if (requiredKeys.length > 0) json.required = requiredKeys;
	if (def.catchall?._zod.def.type === "never") json.additionalProperties = false;
	else if (!def.catchall) {
		if (ctx.io === "output") json.additionalProperties = false;
	} else if (def.catchall) json.additionalProperties = processSchema(def.catchall, ctx, {
		...params,
		path: [...params.path, "additionalProperties"]
	});
};
var unionProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const isExclusive = def.inclusive === false;
	const options = def.options.map((x, i) => processSchema(x, ctx, {
		...params,
		path: [
			...params.path,
			isExclusive ? "oneOf" : "anyOf",
			i
		]
	}));
	if (isExclusive) json.oneOf = options;
	else json.anyOf = options;
};
var intersectionProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const a = processSchema(def.left, ctx, {
		...params,
		path: [
			...params.path,
			"allOf",
			0
		]
	});
	const b = processSchema(def.right, ctx, {
		...params,
		path: [
			...params.path,
			"allOf",
			1
		]
	});
	const isSimpleIntersection = (val) => "allOf" in val && Object.keys(val).length === 1;
	const allOf = [...isSimpleIntersection(a) ? a.allOf : [a], ...isSimpleIntersection(b) ? b.allOf : [b]];
	json.allOf = allOf;
	ctx.intersections.push(allOf);
};
/** JSON object keys are always strings, so a numeric record key schema is re-expressed over the
* numeric-string form the record parser matches. Deferred to `finalize`, after the flatten: a key
* behind a wrapper only carries its own `type` before then, and a union key only has its branches.
*
* A numeric bound cannot apply to a property name, so `minimum` and its siblings are dropped rather
* than carried over: keeping them beside `type: "string"` reproduces the match-nothing schema this
* exists to fix. A key that carries one therefore emits wider than the record parses — `z.record(z.number().min(5), V)`
* accepts `"3"` — which is the deliberate trade, since throwing on it would reject an ordinary schema
* outright. */
function stringifyKeyNames(bySchema, json, visited) {
	if (json.$ref) {
		if (visited.has(json)) return json;
		visited.add(json);
		const def = bySchema.get(json)?.def;
		if (!def) return json;
		const inlined = stringifyKeyNames(bySchema, def, visited);
		return inlined === def ? json : inlined;
	}
	for (const keyword of ["anyOf", "oneOf"]) {
		const branches = json[keyword];
		if (!Array.isArray(branches)) continue;
		const mapped = branches.map((branch) => stringifyKeyNames(bySchema, branch, visited));
		if (mapped.some((branch, i) => branch !== branches[i])) json = {
			...json,
			[keyword]: mapped
		};
	}
	const types = Array.isArray(json.type) ? json.type : [json.type];
	const numericType = !types.includes("string") && types.some((t) => t === "number" || t === "integer");
	const values = json.enum ?? (json.const !== void 0 ? [json.const] : void 0);
	if (!numericType && !values?.some((v) => typeof v === "number")) return json;
	const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf, format, id, ...rest } = json;
	if (rest.enum) rest.enum = rest.enum.map((v) => typeof v === "number" ? String(v) : v);
	else if (typeof rest.const === "number") rest.const = String(rest.const);
	if (!numericType) return rest;
	rest.type = "string";
	if (!values) rest.pattern = (types.includes("number") ? number$1 : integer).source;
	return rest;
}
/** Every record of one conversion, so the carriers are found in a single pass rather than once per record. */
var pendingRecords = /* @__PURE__ */ new WeakMap();
function rewriteKeyNames(ctx) {
	const bySchema = /* @__PURE__ */ new Map();
	for (const entry of ctx.seen.values()) if (entry.def && !bySchema.has(entry.schema)) bySchema.set(entry.schema, entry);
	const rewrites = /* @__PURE__ */ new Map();
	for (const record of pendingRecords.get(ctx) ?? []) {
		const seen = ctx.seen.get(record);
		const names = (seen?.def ?? seen?.schema)?.propertyNames;
		if (!names || names === true || rewrites.has(names)) continue;
		const rewritten = stringifyKeyNames(bySchema, names, /* @__PURE__ */ new Set());
		if (rewritten !== names) rewrites.set(names, rewritten);
	}
	if (!rewrites.size) return;
	for (const entry of ctx.seen.values()) for (const carrier of [entry.schema, entry.def]) {
		const rewritten = carrier && rewrites.get(carrier.propertyNames);
		if (rewritten) carrier.propertyNames = rewritten;
	}
}
var recordProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	json.type = "object";
	const keyType = def.keyType;
	const patterns = aggregateChecks(keyType).patterns;
	if (def.mode === "loose" && patterns && patterns.size > 0) {
		const valueSchema = processSchema(def.valueType, ctx, {
			...params,
			path: [
				...params.path,
				"patternProperties",
				"*"
			]
		});
		json.patternProperties = {};
		for (const pattern of patterns) assignProp(json.patternProperties, exactPattern(pattern).source, valueSchema);
	} else {
		if (ctx.target === "draft-07" || ctx.target === "draft-2020-12") {
			json.propertyNames = processSchema(def.keyType, ctx, {
				...params,
				path: [...params.path, "propertyNames"]
			});
			let pending = pendingRecords.get(ctx);
			if (!pending) {
				pending = [];
				pendingRecords.set(ctx, pending);
				ctx.deferred.push(() => rewriteKeyNames(ctx));
			}
			pending.push(schema);
		}
		json.additionalProperties = processSchema(def.valueType, ctx, {
			...params,
			path: [...params.path, "additionalProperties"]
		});
	}
	const keyValues = keyType._zod.values;
	const omittableOnInput = ctx.io === "input" && inputOptin(def.valueType) !== void 0;
	if (keyValues && !def.partial && !omittableOnInput) {
		const validKeyValues = [...keyValues].filter((v) => typeof v === "string" || typeof v === "number");
		if (validKeyValues.length > 0) json.required = validKeyValues.map(String);
	}
};
var nullableProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const inner = processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	if (ctx.target === "openapi-3.0") {
		seen.ref = def.innerType;
		json.nullable = true;
	} else json.anyOf = [inner, { type: "null" }];
};
var nonoptionalProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
};
/** Round-trips a default value through JSON so the emitted schema is guaranteed to be valid JSON.
* A BigInt has no reliable encoding, so it goes through `unrepresentable` like any other
* unrepresentable value. Returns a sentinel when the caller must not write a default of its own. */
var UNREPRESENTABLE_DEFAULT = Symbol();
function serializeDefaultValue(value, schema, ctx, json, params) {
	let unrepresentable = false;
	const serialized = JSON.stringify(value, (_, val) => {
		if (typeof val !== "bigint") return val;
		unrepresentable = true;
		return null;
	});
	if (!unrepresentable) return JSON.parse(serialized);
	handleUnrepresentable(schema, ctx, json, params, "BigInt defaults cannot be represented in JSON Schema");
	return UNREPRESENTABLE_DEFAULT;
}
var defaultProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
	if (value !== UNREPRESENTABLE_DEFAULT) json.default = value;
};
var prefaultProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	if (ctx.io !== "input") return;
	const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
	if (value !== UNREPRESENTABLE_DEFAULT) json._prefault = value;
};
var catchProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	let catchValue;
	try {
		catchValue = def.catchValue(void 0);
	} catch {
		handleUnrepresentable(schema, ctx, json, params, "Dynamic catch values are not supported in JSON Schema");
		return;
	}
	json.default = catchValue;
};
var pipeProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	const inIsTransform = def.in._zod.traits.has("$ZodTransform");
	const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
	processSchema(innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = innerType;
};
var readonlyProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	json.readOnly = true;
};
var optionalProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
};
var lazyProcessor = (schema, ctx, _json, params) => {
	const innerType = schema._zod.innerType;
	processSchema(innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = innerType;
};
// node_modules/zod/v4/classic/errors.js
var _installedErrorProtos = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
function _lazyMethod(proto, key, make) {
	Object.defineProperty(proto, key, {
		configurable: true,
		enumerable: false,
		get() {
			const value = make(this);
			Object.defineProperty(this, key, {
				value,
				configurable: true,
				writable: true
			});
			return value;
		},
		set(value) {
			Object.defineProperty(this, key, {
				value,
				configurable: true,
				writable: true
			});
		}
	});
}
var initializer = (inst, issues) => {
	$ZodError.init(inst, issues);
	inst.name = "ZodError";
	const proto = Object.getPrototypeOf(inst);
	if (_installedErrorProtos.has(proto)) return;
	_installedErrorProtos.add(proto);
	_lazyMethod(proto, "format", (self) => (mapper) => formatError(self, mapper));
	_lazyMethod(proto, "flatten", (self) => (mapper) => flattenError(self, mapper));
	_lazyMethod(proto, "addIssue", (self) => (issue) => {
		self.issues.push(issue);
		self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
	});
	_lazyMethod(proto, "addIssues", (self) => (issues) => {
		self.issues.push(...issues);
		self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
	});
	Object.defineProperty(proto, "isEmpty", {
		configurable: true,
		enumerable: false,
		get() {
			return this.issues.length === 0;
		}
	});
};
var ZodRealError = /*@__PURE__*/ $constructor("ZodError", initializer, void 0, { Parent: Error });
// node_modules/zod/v4/classic/parse.js
var parse$1 = /* @__PURE__ */ _parse(ZodRealError);
var parseAsync = /* @__PURE__ */ _parseAsync(ZodRealError);
var safeParse = /* @__PURE__ */ _safeParse(ZodRealError);
var safeParseAsync = /* @__PURE__ */ _safeParseAsync(ZodRealError);
var encode = /* @__PURE__ */ _encode(ZodRealError);
var decode = /* @__PURE__ */ _decode(ZodRealError);
var encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
var decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
var safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
var safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
var safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
var safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);
// node_modules/zod/v4/classic/schemas.js
function _ensureDefaultLocale() {
	if (!globalConfig.localeError) config(en_default());
}
function _ensureDefaultMemoizer() {
	if (!globalConfig.memoizer) config({ memoizer: memoizer() });
}
var ZodType = /*@__PURE__*/ $constructor("ZodType", (inst, def) => {
	_ensureDefaultLocale();
	$ZodType.init(inst, def);
	inst.def = def;
	inst.type = def.type;
	return inst;
}, {
	check(...chks) {
		const def = this.def;
		return this.clone(mergeDefs(def, { checks: [...def.checks ?? [], ...chks.map((ch) => typeof ch === "function" ? { _zod: {
			check: ch,
			def: { check: "custom" },
			onattach: []
		} } : ch)] }), { parent: true });
	},
	with(...chks) {
		return this.check(...chks);
	},
	clone(def, params) {
		return clone(this, def, params);
	},
	brand() {
		return this;
	},
	register(reg, meta) {
		reg.add(this, meta);
		return this;
	},
	refine(check, params) {
		return this.check(refine(check, params));
	},
	superRefine(refinement, params) {
		return this.check(superRefine(refinement, params));
	},
	overwrite(fn) {
		return this.check(/* @__PURE__ */ _overwrite(fn));
	},
	optional() {
		return optional(this);
	},
	exactOptional() {
		return exactOptional(this);
	},
	nullable() {
		return nullable(this);
	},
	nullish() {
		return optional(nullable(this));
	},
	nonoptional(params) {
		return nonoptional(this, params);
	},
	array() {
		return array(this);
	},
	or(arg) {
		return union([this, arg]);
	},
	and(arg) {
		return intersection(this, arg);
	},
	transform(tx) {
		return pipe(this, transform(tx));
	},
	default(d) {
		return _default(this, d);
	},
	prefault(d) {
		return prefault(this, d);
	},
	catch(params) {
		return _catch(this, params);
	},
	pipe(target) {
		return pipe(this, target);
	},
	readonly() {
		return readonly(this);
	},
	describe(description) {
		const cl = this.clone();
		globalRegistry.add(cl, { description });
		return cl;
	},
	meta(...args) {
		if (args.length === 0) return globalRegistry.get(this);
		const cl = this.clone();
		globalRegistry.add(cl, args[0]);
		return cl;
	},
	isOptional() {
		return this.safeParse(void 0).success;
	},
	isNullable() {
		return this.safeParse(null).success;
	},
	apply(fn, ...args) {
		return args.length === 0 ? fn(this) : fn(this, ...args);
	},
	get "~standard"() {
		return hide(this, "~standard", {
			...standardProps(this),
			jsonSchema: {
				input: createStandardJSONSchemaMethod(this, "input"),
				output: createStandardJSONSchemaMethod(this, "output")
			}
		});
	},
	set "~standard"(value) {
		own(this, "~standard", value);
	},
	parse: function _parse(data, params) {
		return parse$1(this, data, params, { callee: _parse });
	},
	parseAsync: async function _parseAsync(data, params) {
		return await parseAsync(this, data, params, { callee: _parseAsync });
	},
	safeParse(data, params) {
		return safeParse(this, data, params);
	},
	async safeParseAsync(data, params) {
		return safeParseAsync(this, data, params);
	},
	get spa() {
		return this?.safeParseAsync;
	},
	set spa(value) {
		own(this, "spa", value);
	},
	validate(data, params) {
		return validate(this, data, params);
	},
	validateAsync(data, params) {
		return validateAsync$1(this, data, params);
	},
	encode: function _encode(data, params) {
		return encode(this, data, params, { callee: _encode });
	},
	decode: function _decode(data, params) {
		return decode(this, data, params, { callee: _decode });
	},
	encodeAsync: async function _encodeAsync(data, params) {
		return await encodeAsync(this, data, params, { callee: _encodeAsync });
	},
	decodeAsync: async function _decodeAsync(data, params) {
		return await decodeAsync(this, data, params, { callee: _decodeAsync });
	},
	safeEncode(data, params) {
		return safeEncode(this, data, params);
	},
	safeDecode(data, params) {
		return safeDecode(this, data, params);
	},
	async safeEncodeAsync(data, params) {
		return safeEncodeAsync(this, data, params);
	},
	async safeDecodeAsync(data, params) {
		return safeDecodeAsync(this, data, params);
	},
	toJSONSchema(params) {
		return createToJSONSchemaMethod(this, {})(params);
	},
	get description() {
		return globalRegistry.get(this)?.description;
	},
	get _def() {
		return this._zod.def;
	}
});
/** @internal */
var _ZodString = /*@__PURE__*/ $constructor("_ZodString", (inst, def) => {
	$ZodString.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => stringProcessor(inst, ctx, json, params);
}, /*@__PURE__*/ derived({
	format: (inst) => aggregateChecks(inst).format ?? null,
	minLength: (inst) => aggregateChecks(inst).minimum ?? null,
	maxLength: (inst) => aggregateChecks(inst).maximum ?? null
}, {
	regex(...args) {
		return this.check(/* @__PURE__ */ _regex(...args));
	},
	includes(...args) {
		return this.check(/* @__PURE__ */ _includes(...args));
	},
	startsWith(...args) {
		return this.check(/* @__PURE__ */ _startsWith(...args));
	},
	endsWith(...args) {
		return this.check(/* @__PURE__ */ _endsWith(...args));
	},
	min(...args) {
		return this.check(/* @__PURE__ */ _minLength(...args));
	},
	max(...args) {
		return this.check(/* @__PURE__ */ _maxLength(...args));
	},
	length(...args) {
		return this.check(/* @__PURE__ */ _length(...args));
	},
	nonempty(...args) {
		return this.check(/* @__PURE__ */ _minLength(1, ...args));
	},
	lowercase(params) {
		return this.check(/* @__PURE__ */ _lowercase(params));
	},
	uppercase(params) {
		return this.check(/* @__PURE__ */ _uppercase(params));
	},
	trim() {
		return this.check(/* @__PURE__ */ _trim());
	},
	normalize(...args) {
		return this.check(/* @__PURE__ */ _normalize(...args));
	},
	toLowerCase() {
		return this.check(/* @__PURE__ */ _toLowerCase());
	},
	toUpperCase() {
		return this.check(/* @__PURE__ */ _toUpperCase());
	},
	slugify() {
		return this.check(/* @__PURE__ */ _slugify());
	}
}));
var ZodString = /*@__PURE__*/ $constructor("ZodString", (inst, def) => {
	$ZodString.init(inst, def);
	_ZodString.init(inst, def);
}, {
	email(params) {
		return this.check(/* @__PURE__ */ _email(ZodEmail, params));
	},
	url(params) {
		return this.check(/* @__PURE__ */ _url(ZodURL, params));
	},
	jwt(params) {
		return this.check(/* @__PURE__ */ _jwt(ZodJWT, params));
	},
	emoji(params) {
		return this.check(/* @__PURE__ */ _emoji(ZodEmoji, params));
	},
	guid(params) {
		return this.check(/* @__PURE__ */ _guid(ZodGUID, params));
	},
	uuid(params) {
		return this.check(/* @__PURE__ */ _uuid(ZodUUID, params));
	},
	uuidv4(params) {
		return this.check(/* @__PURE__ */ _uuidv4(ZodUUID, params));
	},
	uuidv6(params) {
		return this.check(/* @__PURE__ */ _uuidv6(ZodUUID, params));
	},
	uuidv7(params) {
		return this.check(/* @__PURE__ */ _uuidv7(ZodUUID, params));
	},
	nanoid(params) {
		return this.check(/* @__PURE__ */ _nanoid(ZodNanoID, params));
	},
	cuid(params) {
		return this.check(/* @__PURE__ */ _cuid(ZodCUID, params));
	},
	cuid2(params) {
		return this.check(/* @__PURE__ */ _cuid2(ZodCUID2, params));
	},
	ulid(params) {
		return this.check(/* @__PURE__ */ _ulid(ZodULID, params));
	},
	base64(params) {
		return this.check(/* @__PURE__ */ _base64(ZodBase64, params));
	},
	base64url(params) {
		return this.check(/* @__PURE__ */ _base64url(ZodBase64URL, params));
	},
	xid(params) {
		return this.check(/* @__PURE__ */ _xid(ZodXID, params));
	},
	ksuid(params) {
		return this.check(/* @__PURE__ */ _ksuid(ZodKSUID, params));
	},
	ipv4(params) {
		return this.check(/* @__PURE__ */ _ipv4(ZodIPv4, params));
	},
	ipv6(params) {
		return this.check(/* @__PURE__ */ _ipv6(ZodIPv6, params));
	},
	cidrv4(params) {
		return this.check(/* @__PURE__ */ _cidrv4(ZodCIDRv4, params));
	},
	cidrv6(params) {
		return this.check(/* @__PURE__ */ _cidrv6(ZodCIDRv6, params));
	},
	e164(params) {
		return this.check(/* @__PURE__ */ _e164(ZodE164, params));
	},
	datetime(params) {
		return this.check(/* @__PURE__ */ _isoDateTime(ZodISODateTime, params));
	},
	date(params) {
		return this.check(/* @__PURE__ */ _isoDate(ZodISODate, params));
	},
	time(params) {
		return this.check(/* @__PURE__ */ _isoTime(ZodISOTime, params));
	},
	duration(params) {
		return this.check(/* @__PURE__ */ _isoDuration(ZodISODuration, params));
	}
});
function string(params) {
	return /* @__PURE__ */ _string(ZodString, params);
}
var ZodStringFormat = /*@__PURE__*/ $constructor("ZodStringFormat", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	_ZodString.init(inst, def);
});
var ZodISODateTime = /*@__PURE__*/ $constructor("ZodISODateTime", (inst, def) => {
	$ZodISODateTime.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodISODate = /*@__PURE__*/ $constructor("ZodISODate", (inst, def) => {
	$ZodISODate.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodISOTime = /*@__PURE__*/ $constructor("ZodISOTime", (inst, def) => {
	$ZodISOTime.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodISODuration = /*@__PURE__*/ $constructor("ZodISODuration", (inst, def) => {
	$ZodISODuration.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodEmail = /*@__PURE__*/ $constructor("ZodEmail", (inst, def) => {
	$ZodEmail.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodGUID = /*@__PURE__*/ $constructor("ZodGUID", (inst, def) => {
	$ZodGUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodUUID = /*@__PURE__*/ $constructor("ZodUUID", (inst, def) => {
	$ZodUUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodURL = /*@__PURE__*/ $constructor("ZodURL", (inst, def) => {
	$ZodURL.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodEmoji = /*@__PURE__*/ $constructor("ZodEmoji", (inst, def) => {
	$ZodEmoji.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodNanoID = /*@__PURE__*/ $constructor("ZodNanoID", (inst, def) => {
	$ZodNanoID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link ZodCUID2} instead.
* See https://github.com/paralleldrive/cuid.
*/
var ZodCUID = /*@__PURE__*/ $constructor("ZodCUID", (inst, def) => {
	$ZodCUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodCUID2 = /*@__PURE__*/ $constructor("ZodCUID2", (inst, def) => {
	$ZodCUID2.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodULID = /*@__PURE__*/ $constructor("ZodULID", (inst, def) => {
	$ZodULID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodXID = /*@__PURE__*/ $constructor("ZodXID", (inst, def) => {
	$ZodXID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodKSUID = /*@__PURE__*/ $constructor("ZodKSUID", (inst, def) => {
	$ZodKSUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodIPv4 = /*@__PURE__*/ $constructor("ZodIPv4", (inst, def) => {
	$ZodIPv4.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodIPv6 = /*@__PURE__*/ $constructor("ZodIPv6", (inst, def) => {
	$ZodIPv6.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodCIDRv4 = /*@__PURE__*/ $constructor("ZodCIDRv4", (inst, def) => {
	$ZodCIDRv4.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodCIDRv6 = /*@__PURE__*/ $constructor("ZodCIDRv6", (inst, def) => {
	$ZodCIDRv6.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodBase64 = /*@__PURE__*/ $constructor("ZodBase64", (inst, def) => {
	$ZodBase64.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodBase64URL = /*@__PURE__*/ $constructor("ZodBase64URL", (inst, def) => {
	$ZodBase64URL.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodE164 = /*@__PURE__*/ $constructor("ZodE164", (inst, def) => {
	$ZodE164.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodJWT = /*@__PURE__*/ $constructor("ZodJWT", (inst, def) => {
	$ZodJWT.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodNumber = /*@__PURE__*/ $constructor("ZodNumber", (inst, def) => {
	$ZodNumber.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => numberProcessor(inst, ctx, json, params);
	inst.isFinite = true;
}, /*@__PURE__*/ derived({
	minValue: (inst) => {
		const { minimum, exclusiveMinimum } = aggregateChecks(inst);
		return Math.max(minimum ?? Number.NEGATIVE_INFINITY, exclusiveMinimum ?? Number.NEGATIVE_INFINITY);
	},
	maxValue: (inst) => {
		const { maximum, exclusiveMaximum } = aggregateChecks(inst);
		return Math.min(maximum ?? Number.POSITIVE_INFINITY, exclusiveMaximum ?? Number.POSITIVE_INFINITY);
	},
	isInt: (inst) => {
		const { isInt, multipleOf } = aggregateChecks(inst);
		return !!isInt || !!multipleOf?.some(Number.isSafeInteger);
	},
	format: (inst) => aggregateChecks(inst).format ?? null
}, {
	gt(value, params) {
		return this.check(/* @__PURE__ */ _gt(value, params));
	},
	gte(value, params) {
		return this.check(/* @__PURE__ */ _gte(value, params));
	},
	min(value, params) {
		return this.check(/* @__PURE__ */ _gte(value, params));
	},
	lt(value, params) {
		return this.check(/* @__PURE__ */ _lt(value, params));
	},
	lte(value, params) {
		return this.check(/* @__PURE__ */ _lte(value, params));
	},
	max(value, params) {
		return this.check(/* @__PURE__ */ _lte(value, params));
	},
	int(params) {
		return this.check(int(params));
	},
	safe(params) {
		return this.check(int(params));
	},
	positive(params) {
		return this.check(/* @__PURE__ */ _gt(0, params));
	},
	nonnegative(params) {
		return this.check(/* @__PURE__ */ _gte(0, params));
	},
	negative(params) {
		return this.check(/* @__PURE__ */ _lt(0, params));
	},
	nonpositive(params) {
		return this.check(/* @__PURE__ */ _lte(0, params));
	},
	multipleOf(value, params) {
		return this.check(/* @__PURE__ */ _multipleOf(value, params));
	},
	step(value, params) {
		return this.check(/* @__PURE__ */ _multipleOf(value, params));
	},
	finite() {
		return this;
	}
}));
function number(params) {
	return /* @__PURE__ */ _number(ZodNumber, params);
}
var ZodNumberFormat = /*@__PURE__*/ $constructor("ZodNumberFormat", (inst, def) => {
	$ZodNumberFormat.init(inst, def);
	ZodNumber.init(inst, def);
});
function int(params) {
	return /* @__PURE__ */ _int(ZodNumberFormat, params);
}
var ZodBoolean = /*@__PURE__*/ $constructor("ZodBoolean", (inst, def) => {
	$ZodBoolean.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => booleanProcessor(inst, ctx, json, params);
});
function boolean(params) {
	return /* @__PURE__ */ _boolean(ZodBoolean, params);
}
var ZodUnknown = /*@__PURE__*/ $constructor("ZodUnknown", (inst, def) => {
	$ZodUnknown.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => void 0;
});
function unknown() {
	return /* @__PURE__ */ _unknown(ZodUnknown);
}
var ZodNever = /*@__PURE__*/ $constructor("ZodNever", (inst, def) => {
	$ZodNever.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => neverProcessor(inst, ctx, json, params);
});
function never(params) {
	return /* @__PURE__ */ _never(ZodNever, params);
}
var ZodArray = /*@__PURE__*/ $constructor("ZodArray", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodArray.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => arrayProcessor(inst, ctx, json, params);
	inst.element = def.element;
}, {
	min(n, params) {
		return this.check(/* @__PURE__ */ _minLength(n, params));
	},
	nonempty(params) {
		return this.check(/* @__PURE__ */ _minLength(1, params));
	},
	max(n, params) {
		return this.check(/* @__PURE__ */ _maxLength(n, params));
	},
	length(n, params) {
		return this.check(/* @__PURE__ */ _length(n, params));
	},
	unwrap() {
		return this.element;
	}
});
function array(element, params) {
	return /* @__PURE__ */ _array(ZodArray, element, params);
}
var ZodObject = /*@__PURE__*/ $constructor("ZodObject", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodObjectJIT.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => objectProcessor(inst, ctx, json, params);
	installLazyProp(inst, "shape", (self) => self._zod.def.shape, false);
}, {
	keyof() {
		return _enum(Object.keys(this._zod.def.shape));
	},
	catchall(catchall) {
		return this.clone(mergeDefs(this._zod.def, { catchall }));
	},
	passthrough() {
		return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
	},
	loose() {
		return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
	},
	strict() {
		return this.clone(mergeDefs(this._zod.def, { catchall: never() }));
	},
	strip() {
		return this.clone(mergeDefs(this._zod.def, { catchall: void 0 }));
	},
	extend(incoming) {
		return extend(this, incoming);
	},
	safeExtend(incoming) {
		return safeExtend(this, incoming);
	},
	merge(other) {
		return merge(this, other);
	},
	pick(mask) {
		return pick(this, mask);
	},
	omit(mask) {
		return omit(this, mask);
	},
	partial(...args) {
		return partial(ZodOptional, this, args[0]);
	},
	exactPartial(...args) {
		return partial(ZodExactOptional, this, args[0], "exactPartial");
	},
	required(...args) {
		return required(ZodNonOptional, this, args[0]);
	}
});
function object(shape, params) {
	return new ZodObject({
		type: "object",
		shape: shape ?? {},
		...normalizeParams(params)
	});
}
var ZodUnion = /*@__PURE__*/ $constructor("ZodUnion", (inst, def) => {
	$ZodUnion.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => unionProcessor(inst, ctx, json, params);
	inst.options = def.options;
});
function union(options, params) {
	return new ZodUnion({
		type: "union",
		options,
		...normalizeParams(params)
	});
}
var ZodIntersection = /*@__PURE__*/ $constructor("ZodIntersection", (inst, def) => {
	$ZodIntersection.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => intersectionProcessor(inst, ctx, json, params);
});
function intersection(left, right) {
	return new ZodIntersection({
		type: "intersection",
		left,
		right
	});
}
var ZodRecord = /*@__PURE__*/ $constructor("ZodRecord", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodRecord.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => recordProcessor(inst, ctx, json, params);
	inst.keyType = def.keyType;
	inst.valueType = def.valueType;
});
function record(keyType, valueType, params) {
	if (!valueType || !valueType._zod) return new ZodRecord({
		type: "record",
		keyType: string(),
		valueType: keyType,
		...normalizeParams(valueType)
	});
	return new ZodRecord({
		type: "record",
		keyType,
		valueType,
		...normalizeParams(params)
	});
}
var ZodEnum = /*@__PURE__*/ $constructor("ZodEnum", (inst, def) => {
	$ZodEnum.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => enumProcessor(inst, ctx, json, params);
	inst.enum = def.entries;
	inst.options = [...inst._zod.values];
	const keys = new Set(Object.keys(def.entries));
	inst.extract = (values, params) => {
		const newEntries = {};
		for (const value of values) if (keys.has(value)) newEntries[value] = def.entries[value];
		else throw new Error(`Key ${value} not found in enum`);
		return new ZodEnum({
			...def,
			checks: [],
			...normalizeParams(params),
			entries: newEntries
		});
	};
	inst.exclude = (values, params) => {
		const newEntries = { ...def.entries };
		for (const value of values) if (keys.has(value)) delete newEntries[value];
		else throw new Error(`Key ${value} not found in enum`);
		return new ZodEnum({
			...def,
			checks: [],
			...normalizeParams(params),
			entries: newEntries
		});
	};
});
function _enum(values, params) {
	return new ZodEnum({
		type: "enum",
		entries: Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values,
		...normalizeParams(params)
	});
}
var ZodTransform = /*@__PURE__*/ $constructor("ZodTransform", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodTransform.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => transformProcessor(inst, ctx, json, params);
	inst._zod.parse = (payload, _ctx) => {
		if (_ctx.direction === "backward") throw new $ZodEncodeError(inst.constructor.name);
		payload.addIssue = (issue$1) => {
			if (typeof issue$1 === "string") payload.issues.push(issue(issue$1, payload.value, def));
			else {
				const _issue = issue$1;
				if (_issue.fatal) _issue.continue = false;
				_issue.code ?? (_issue.code = "custom");
				if (!("input" in _issue)) _issue.input = payload.value;
				_issue.inst ?? (_issue.inst = inst);
				payload.issues.push(issue(_issue));
			}
		};
		const output = def.transform(payload.value, payload);
		if (output instanceof Promise) return output.then((output) => {
			payload.value = output;
			return payload;
		});
		payload.value = output;
		return payload;
	};
});
function transform(fn) {
	return new ZodTransform({
		type: "transform",
		transform: fn
	});
}
var ZodOptional = /*@__PURE__*/ $constructor("ZodOptional", (inst, def) => {
	$ZodOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
	return new ZodOptional({
		type: "optional",
		innerType
	});
}
var ZodExactOptional = /*@__PURE__*/ $constructor("ZodExactOptional", (inst, def) => {
	$ZodExactOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
	return new ZodExactOptional({
		type: "optional",
		innerType
	});
}
var ZodNullable = /*@__PURE__*/ $constructor("ZodNullable", (inst, def) => {
	$ZodNullable.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => nullableProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
	return new ZodNullable({
		type: "nullable",
		innerType
	});
}
var ZodDefault = /*@__PURE__*/ $constructor("ZodDefault", (inst, def) => {
	$ZodDefault.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => defaultProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
	inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
	return new ZodDefault({
		type: "default",
		innerType,
		get defaultValue() {
			return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
		}
	});
}
var ZodPrefault = /*@__PURE__*/ $constructor("ZodPrefault", (inst, def) => {
	$ZodPrefault.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => prefaultProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
	return new ZodPrefault({
		type: "prefault",
		innerType,
		get defaultValue() {
			return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
		}
	});
}
var ZodNonOptional = /*@__PURE__*/ $constructor("ZodNonOptional", (inst, def) => {
	$ZodNonOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => nonoptionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
	return new ZodNonOptional({
		type: "nonoptional",
		innerType,
		...normalizeParams(params)
	});
}
var ZodCatch = /*@__PURE__*/ $constructor("ZodCatch", (inst, def) => {
	$ZodCatch.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => catchProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
	inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
	return new ZodCatch({
		type: "catch",
		innerType,
		catchValue: typeof catchValue === "function" ? catchValue : constantCatch(catchValue)
	});
}
var ZodPipe = /*@__PURE__*/ $constructor("ZodPipe", (inst, def) => {
	$ZodPipe.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => pipeProcessor(inst, ctx, json, params);
	inst.in = def.in;
	inst.out = def.out;
});
function pipe(in_, out) {
	return new ZodPipe({
		type: "pipe",
		in: in_,
		out
	});
}
var ZodReadonly = /*@__PURE__*/ $constructor("ZodReadonly", (inst, def) => {
	$ZodReadonly.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => readonlyProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
	return new ZodReadonly({
		type: "readonly",
		innerType
	});
}
var ZodLazy = /*@__PURE__*/ $constructor("ZodLazy", (inst, def) => {
	$ZodLazy.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => lazyProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.getter();
});
function lazy(getter) {
	return new ZodLazy({
		type: "lazy",
		getter
	});
}
var ZodCustom = /*@__PURE__*/ $constructor("ZodCustom", (inst, def) => {
	$ZodCustom.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => customProcessor(inst, ctx, json, params);
});
function refine(fn, _params = {}) {
	return /* @__PURE__ */ _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
	return /* @__PURE__ */ _superRefine(fn, params);
}
// node_modules/@lumoauth/shared/dist/index.mjs
var PermissionCache = class {
	constructor(options = {}) {
		this.store = /* @__PURE__ */ new Map();
		this.ttl = options.ttl ?? 3e5;
		this.maxSize = options.maxSize ?? 1e3;
	}
	/** Get a cached value, or `undefined` if missing / expired. */
	get(key) {
		const entry = this.store.get(key);
		if (!entry) return void 0;
		if (Date.now() > entry.expiresAt) {
			this.store.delete(key);
			return;
		}
		return entry.value;
	}
	/** Store a value with the configured TTL. */
	set(key, value) {
		if (this.store.size >= this.maxSize) {
			const oldestKey = this.store.keys().next().value;
			if (oldestKey !== void 0) this.store.delete(oldestKey);
		}
		this.store.set(key, {
			value,
			expiresAt: Date.now() + this.ttl
		});
	}
	/** Check whether a non-expired entry exists. */
	has(key) {
		return this.get(key) !== void 0;
	}
	/** Remove a single entry. */
	delete(key) {
		this.store.delete(key);
	}
	/** Clear the entire cache. Call when user roles change. */
	clear() {
		this.store.clear();
	}
	/** Number of entries currently stored (including expired). */
	get size() {
		return this.store.size;
	}
};
var LumoAuthError = class extends Error {
	constructor(message, code, statusCode, cause) {
		super(message);
		this.code = code;
		this.statusCode = statusCode;
		this.cause = cause;
		this.name = "LumoAuthError";
	}
};
var LumoAuthApiError = class extends LumoAuthError {
	constructor(message, code, statusCode, body) {
		super(message, code, statusCode);
		this.body = body;
		this.name = "LumoAuthApiError";
	}
};
var LumoAuthAuthenticationError = class extends LumoAuthApiError {
	constructor(message = "Authentication failed — check your access token.", body) {
		super(message, "AUTHENTICATION_ERROR", 401, body);
		this.name = "LumoAuthAuthenticationError";
	}
};
var LumoAuthAuthError = LumoAuthAuthenticationError;
var LumoAuthPermissionDeniedError = class extends LumoAuthApiError {
	constructor(message = "Permission denied.", body) {
		super(message, "PERMISSION_DENIED", 403, body);
		this.name = "LumoAuthPermissionDeniedError";
		this.requiredScopes = extractRequiredScopes(body);
	}
};
function extractRequiredScopes(body) {
	if (typeof body !== "object" || body === null) return [];
	const details = body.details;
	if (typeof details !== "object" || details === null) return [];
	const raw = details.required_scopes;
	if (!Array.isArray(raw)) return [];
	return raw.filter((s) => typeof s === "string" && s !== "");
}
var LumoAuthNotFoundError = class extends LumoAuthApiError {
	constructor(message = "Resource not found.", body) {
		super(message, "NOT_FOUND", 404, body);
		this.name = "LumoAuthNotFoundError";
	}
};
var LumoAuthRateLimitError = class extends LumoAuthApiError {
	constructor(message = "Rate limited.", retryAfter, body) {
		super(message, "RATE_LIMITED", 429, body);
		this.name = "LumoAuthRateLimitError";
		this.retryAfter = retryAfter;
	}
};
var LumoAuthValidationError = class extends LumoAuthError {
	constructor(message, issues) {
		super(message, "VALIDATION_ERROR");
		this.issues = issues;
		this.name = "LumoAuthValidationError";
	}
};
var LumoAuthConfigError = class extends LumoAuthError {
	constructor(message) {
		super(message, "CONFIG_ERROR");
		this.name = "LumoAuthConfigError";
	}
};
var LumoAuthNetworkError = class extends LumoAuthError {
	constructor(message, cause) {
		super(message, "NETWORK_ERROR", void 0, cause);
		this.name = "LumoAuthNetworkError";
	}
};
var LumoAuthApprovalDeniedError = class extends LumoAuthError {
	constructor(message = "Approval was denied.", approval) {
		super(message, "APPROVAL_DENIED");
		this.approval = approval;
		this.name = "LumoAuthApprovalDeniedError";
	}
};
var LumoAuthApprovalTimeoutError = class extends LumoAuthError {
	constructor(message = "Approval timed out before the user responded.", approval) {
		super(message, "APPROVAL_TIMEOUT");
		this.approval = approval;
		this.name = "LumoAuthApprovalTimeoutError";
	}
};
var LumoAuthApprovalNotDeliveredError = class extends LumoAuthError {
	constructor(message = "The approval request did not reach a device.", reason = "no_enrolled_device", taskId = null, body) {
		super(message, "APPROVAL_NOT_DELIVERED");
		this.reason = reason;
		this.taskId = taskId;
		this.body = body;
		this.name = "LumoAuthApprovalNotDeliveredError";
	}
};
var LumoAuthBudgetExceededError = class extends LumoAuthError {
	constructor(message = "Agent budget exceeded.", budget) {
		super(message, "BUDGET_EXCEEDED");
		this.budget = budget;
		this.name = "LumoAuthBudgetExceededError";
	}
};
var ROUTES = {
	"permissions.check": {
		method: "POST",
		path: "/api/v1/authz/check"
	},
	"permissions.checkBulk": {
		method: "POST",
		path: "/api/v1/authz/check-bulk"
	},
	"permissions.checkAny": {
		method: "POST",
		path: "/api/v1/authz/check-any"
	},
	"permissions.checkAll": {
		method: "POST",
		path: "/api/v1/authz/check-all"
	},
	"permissions.list": {
		method: "GET",
		path: "/api/v1/authz/permissions"
	},
	"zanzibar.check": {
		method: "POST",
		path: "/api/v1/authz/zanzibar/check"
	},
	"zanzibar.expand": {
		method: "POST",
		path: "/api/v1/authz/zanzibar/expand"
	},
	"abac.check": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/abac/check"
	},
	"abac.checkBulk": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/abac/check-bulk"
	},
	"abac.myAttributes": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/abac/my-attributes"
	},
	"abac.setUserAttribute": {
		method: "PUT",
		path: "/orgs/{orgId}/api/v1/abac/users/{userId}/attributes/{attributeSlug}"
	},
	"abac.resourceAttributes": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/abac/resources/{resourceType}/{resourceId}/attributes"
	},
	"abac.setResourceAttribute": {
		method: "PUT",
		path: "/orgs/{orgId}/api/v1/abac/resources/{resourceType}/{resourceId}/attributes/{attributeSlug}"
	},
	"abac.attributeDefinitions": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/abac/attribute-definitions"
	},
	"oauth.authorize": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/oauth/authorize"
	},
	"oauth.token": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/oauth/token"
	},
	"oauth.revoke": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/oauth/revoke"
	},
	"oauth.userinfo": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/oauth/userinfo"
	},
	"oauth.logout": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/oauth/logout"
	},
	"oauth.loginJson": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/oauth/login/json"
	},
	"web.checkEmail": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/oauth/check-email"
	},
	"web.magicLink": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/oauth/magic-link"
	},
	"agents.ask": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/agents/ask"
	},
	"agents.me": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/agents/me"
	},
	"agents.reportUsage": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/agents/me/usage"
	},
	"agents.authorizeMcpTool": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/agents/me/mcp/authorize"
	},
	"agents.register": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/agents/register"
	},
	"approvals.create": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/agents/me/approvals"
	},
	"approvals.status": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/agents/me/approvals/{token}/status"
	},
	"jit.createTask": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/jit/task"
	},
	"jit.completeTask": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/jit/task/{taskId}/complete"
	},
	"jit.evaluateTask": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/jit/task/{taskId}/evaluate"
	},
	"jit.request": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/jit/request"
	},
	"jit.requestStatus": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/jit/request/{requestId}/status"
	},
	"jit.token": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/jit/request/{requestId}/token"
	},
	"jit.pending": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/jit/pending"
	},
	"mcp.authorizeTool": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/mcp/servers/{serverId}/tools/authorize"
	},
	"poppy.verifyRequest": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/poppy/sessions/verify"
	},
	"poppy.getSessionStatus": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/poppy/sessions/status"
	},
	"poppy.endSession": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/poppy/sessions/end"
	},
	"aauth.agentToken": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/aauth/agent/token"
	},
	"aauth.agentAuth": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/aauth/agent/auth"
	},
	"aauth.tokenRevoke": {
		method: "POST",
		path: "/orgs/{orgId}/api/v1/aauth/token/revoke"
	},
	"aauth.jwks": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/aauth/jwks.json"
	},
	"aauth.issuerMetadata": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/.well-known/aauth-issuer"
	},
	"aauth.agentMetadata": {
		method: "GET",
		path: "/orgs/{orgId}/api/v1/.well-known/aauth-agent"
	}
};
function buildPath(path, params = {}) {
	return path.replace(/\{([^}]+)\}/g, (_, name) => {
		const value = params[name];
		if (value === void 0 || value === null || value === "") throw new Error(`Missing route parameter "${name}" for path ${path}`);
		return encodeURIComponent(String(value));
	});
}
function routePath(name, params = {}) {
	return buildPath(ROUTES[name].path, params);
}
var ORG_SEGMENT = "/orgs/{orgId}";
var LOOPBACK_HOSTS = [
	"localhost",
	"127.0.0.1",
	"[::1]"
];
function normalizeCustomDomain(value) {
	if (value === void 0 || value === null) return void 0;
	const invalid2 = () => new LumoAuthConfigError("customDomain must be a host name or an https:// origin, for example auth.acme.com or https://auth.acme.com. It takes no path, query, fragment or credentials, and http:// only for localhost.");
	if (typeof value !== "string") throw invalid2();
	const raw = value.trim();
	if (raw === "") return void 0;
	if (/[\s?#@\\]/.test(raw)) throw invalid2();
	let url;
	try {
		url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
	} catch {
		throw invalid2();
	}
	const loopback = LOOPBACK_HOSTS.includes(url.hostname);
	if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback) || url.hostname === "" || url.username !== "" || url.password !== "" || url.pathname !== "/" || url.search !== "" || url.hash !== "") throw invalid2();
	return `${url.protocol}//${url.host}`;
}
function resolveRoutePath(path, params = {}, customDomain = false) {
	if (customDomain && (path === ORG_SEGMENT || path.startsWith(`${ORG_SEGMENT}/`))) return buildPath(path.slice(ORG_SEGMENT.length) || "/", params);
	return buildPath(path, params);
}
function apiBaseOfIssuer(issuer) {
	const base = issuer.replace(/\/+$/, "");
	return /\/api\/v1$/.test(base) ? base : `${base}/api/v1`;
}
var LumoAuthAddress = class {
	/** @throws LumoAuthConfigError when `customDomain` is malformed. */
	constructor(config) {
		this.customDomain = normalizeCustomDomain(config.customDomain);
		this.baseUrl = this.customDomain ?? (config.baseUrl ?? "").trim().replace(/\/+$/, "");
		this.orgId = config.orgId ?? "";
	}
	/**
	* This address, after a check that it has an origin to send requests to.
	*
	* @throws LumoAuthConfigError when neither `baseUrl` nor `customDomain` is set.
	*/
	required() {
		if (this.baseUrl === "") throw new LumoAuthConfigError("baseUrl is required (or customDomain, for an organization on its own domain).");
		return this;
	}
	/** `true` when the organization is addressed on its custom domain. */
	get isCustomDomain() {
		return this.customDomain !== void 0;
	}
	/** `true` when a route of the organization can be addressed: on a custom domain, or with an organization slug. */
	get hasOrganization() {
		return this.isCustomDomain || this.orgId !== "";
	}
	/** The path of a route. `orgId` defaults to this address's organization. */
	path(route, params = {}) {
		return resolveRoutePath(ROUTES[route].path, {
			orgId: this.orgId,
			...params
		}, this.isCustomDomain);
	}
	/** The absolute URL of a route. */
	url(route, params = {}) {
		return `${this.baseUrl}${this.path(route, params)}`;
	}
	/**
	* The absolute URL of a path that is given in the registry's form, for
	* example `/orgs/{orgId}/login` for a hosted page.
	*/
	urlOf(path, params = {}) {
		return `${this.baseUrl}${resolveRoutePath(path, {
			orgId: this.orgId,
			...params
		}, this.isCustomDomain)}`;
	}
	/**
	* The issuer identifier: what a token of this organization names in
	* `iss`, and the audience of a client assertion. On a custom domain it
	* is the bare domain.
	*/
	get issuer() {
		return this.isCustomDomain ? this.baseUrl : this.urlOf(`${ORG_SEGMENT}/api/v1`);
	}
	/** The address under which the organization's API and `.well-known` documents are served. */
	get apiBase() {
		return this.urlOf(`${ORG_SEGMENT}/api/v1`);
	}
	/** A `.well-known` document of the organization, for example `openid-configuration` or `jwks.json`. */
	wellKnown(document) {
		return `${this.apiBase}/.well-known/${document}`;
	}
	/** A hosted page of the organization, for example `page('login')` or `page('register')`. */
	page(name) {
		return this.urlOf(`${ORG_SEGMENT}/${name.replace(/^\/+/, "")}`);
	}
	/**
	* Turn a path that the caller wrote into the path to request. On a
	* custom domain, a path that starts with the `/orgs/` segment of THIS
	* organization loses that segment. The organization must be known: a
	* segment of an unknown or another organization is left as it is.
	*/
	rawPath(path) {
		if (!this.isCustomDomain || this.orgId === "") return path;
		const own = `/orgs/${encodeURIComponent(this.orgId)}`;
		return path.startsWith(`${own}/`) ? path.slice(own.length) : path;
	}
};
var CheckSubjectSchema = object({
	type: _enum(["user", "agent"]),
	id: string().min(1, "Subject id is required")
});
var CheckPermissionRequestSchema = object({
	permission: string().min(1, "Permission slug is required"),
	context: record(string(), unknown()).optional(),
	subject: CheckSubjectSchema.optional()
});
var CheckPermissionResponseSchema = object({
	allowed: boolean(),
	permission: string(),
	/** Present when the subject is a user (legacy alias of `subject_id`). */
	user_id: union([string(), number()]).optional(),
	subject_type: _enum(["user", "agent"]).optional(),
	subject_id: string().optional(),
	context: record(string(), unknown()).optional()
});
var CheckBulkRequestSchema = object({
	permissions: array(string().min(1)).min(1, "At least one permission required"),
	context: record(string(), unknown()).optional(),
	subject: CheckSubjectSchema.optional()
});
var CheckBulkResponseSchema = object({
	results: record(string(), boolean()),
	/** Present when the subject is a user (legacy alias of `subject_id`). */
	user_id: union([string(), number()]).optional(),
	subject_type: _enum(["user", "agent"]).optional(),
	subject_id: string().optional(),
	context: record(string(), unknown()).optional()
});
var CheckMultipleRequestSchema = object({
	permissions: array(string().min(1)).min(1, "At least one permission required"),
	context: record(string(), unknown()).optional(),
	subject: CheckSubjectSchema.optional()
});
var CheckMultipleResponseSchema = object({
	allowed: boolean(),
	permissions: array(string()),
	/** Present when the subject is a user (legacy alias of `subject_id`). */
	user_id: union([string(), number()]).optional(),
	subject_type: _enum(["user", "agent"]).optional(),
	subject_id: string().optional(),
	context: record(string(), unknown()).optional()
});
var PermissionObjectSchema = object({
	slug: string(),
	description: string().nullable(),
	source: string()
});
var ListPermissionsResponseSchema = object({
	user_id: union([string(), number()]),
	permissions: array(PermissionObjectSchema),
	count: number()
});
var ZanzibarCheckRequestSchema = object({
	object: string().min(1).regex(/^[^:]+:.+$/, "Object must be in \"namespace:id\" format (e.g. \"document:123\")"),
	relation: string().min(1, "Relation is required (e.g. \"viewer\", \"editor\", \"owner\")"),
	subject: string().min(1).regex(/^[^:]+:.+$/, "Subject must be in \"namespace:id\" or \"namespace:id#relation\" format")
});
var ZanzibarCheckResponseSchema = object({
	allowed: boolean(),
	object: string(),
	relation: string(),
	subject: string().optional(),
	user: string().optional()
});
var ZanzibarExpandRequestSchema = ZanzibarCheckRequestSchema.omit({ subject: true });
var ZanzibarUsersetNodeSchema = lazy(() => object({
	type: _enum([
		"union",
		"intersection",
		"leaf"
	]),
	object: string(),
	relation: string(),
	children: array(ZanzibarUsersetNodeSchema).optional(),
	subjects: array(string()).optional()
}));
var ZanzibarExpandResponseSchema = object({ tree: ZanzibarUsersetNodeSchema });
var AbacConditionSchema = lazy(() => union([object({
	subject: string(),
	operator: _enum([
		"equals",
		"not_equals",
		"in",
		"not_in",
		"contains",
		"not_contains",
		"gt",
		"lt",
		"gte",
		"lte",
		"matches",
		"exists",
		"not_exists"
	]),
	value: unknown().optional()
}), object({
	operator: _enum(["AND", "OR"]),
	conditions: array(AbacConditionSchema)
})]));
var AbacContextSchema = object({
	/** @deprecated LumoAuth does not read caller-supplied resource attributes; the SDK does not send them. */
	resource: record(string(), unknown()).optional(),
	/** @deprecated Put environment keys at the top level of `context`. */
	environment: record(string(), unknown()).optional()
}).catchall(unknown());
var AbacCheckRequestSchema = object({
	resourceType: string().min(1, "Resource type is required"),
	action: string().min(1, "Action is required"),
	resourceId: string().optional(),
	context: AbacContextSchema.optional()
});
var AbacMatchedPolicySchema = object({
	id: union([string(), number()]).nullable().optional(),
	name: string().nullable().optional(),
	effect: _enum(["allow", "deny"]).optional(),
	priority: number().optional()
}).passthrough();
var AbacCheckResponseSchema = object({
	allowed: boolean(),
	reason: string().optional(),
	matchedPolicies: array(AbacMatchedPolicySchema).optional(),
	user_id: union([string(), number()]).optional(),
	resourceType: string().optional(),
	action: string().optional(),
	resourceId: string().nullable().optional(),
	evaluationContext: object({
		user: record(string(), unknown()).optional(),
		resource: record(string(), unknown()).optional(),
		environment: record(string(), unknown()).optional()
	}).optional()
});
var AbacBulkCheckItemSchema = object({
	resourceType: string().min(1),
	action: string().min(1),
	resourceId: string().optional()
});
var AbacBulkChecksSchema = array(AbacBulkCheckItemSchema).min(1, "At least one check is required").max(100, "Maximum 100 checks per bulk check");
var AbacBulkCheckRequestSchema = object({
	checks: AbacBulkChecksSchema.optional(),
	/** @deprecated Renamed to `checks`. */
	requests: AbacBulkChecksSchema.optional(),
	context: AbacContextSchema.optional()
}).refine((v) => v.checks === void 0 !== (v.requests === void 0), { message: "Pass exactly one of `checks` or `requests` (the deprecated name)" });
var AbacBulkCheckResultSchema = object({
	index: number().optional(),
	resourceType: string().optional(),
	action: string().optional(),
	resourceId: string().nullable().optional(),
	allowed: boolean(),
	reason: string().optional(),
	/** Present only for an entry that LumoAuth could not evaluate. */
	error: string().optional()
}).passthrough();
var AbacBulkCheckResponseSchema = object({
	results: array(AbacBulkCheckResultSchema),
	user_id: union([string(), number()]).optional()
});
var AbacUserAttributesResponseSchema = record(string(), unknown());
var AbacResourceAttributesResponseSchema = record(string(), unknown());
var AbacAttributeDefinitionSchema = object({
	id: string(),
	name: string(),
	slug: string(),
	description: string().nullable().optional(),
	attributeType: _enum([
		"user",
		"resource",
		"environment"
	]),
	dataType: _enum([
		"string",
		"number",
		"boolean",
		"array",
		"date"
	]),
	validationRules: record(string(), unknown()).nullable().optional(),
	isActive: boolean().optional()
});
var ApiErrorResponseSchema = object({
	error: string(),
	code: string().optional()
});
function toSubject(options) {
	if (!options) return void 0;
	const { userId, agentId } = options;
	if (userId && agentId) throw new LumoAuthValidationError("Pass either userId or agentId, not both", []);
	if (userId) return {
		type: "user",
		id: userId
	};
	if (agentId) return {
		type: "agent",
		id: agentId
	};
}
var PermissionsModule = class {
	constructor(http, options = {}) {
		this.http = http;
		if (options.cache === false) this.cache = null;
		else {
			const cacheOpts = typeof options.cache === "object" ? options.cache : {};
			this.cache = new PermissionCache(cacheOpts);
		}
	}
	/**
	* Check if the authenticated user has a specific permission.
	*
	* @param permission  Permission slug, e.g. `"document.edit"`
	* @param context     Optional context for ABAC evaluation. The server reads
	*                    `resource_id` (the resource whose stored attributes the
	*                    policies see) and the slugs of the environment attributes
	*                    that your organization defined. Any other key is ignored.
	* @param options     Optional subject: check this user or agent instead of
	*                    the caller (needs `authz:check`, see {@link CheckSubjectOptions})
	* @returns `true` if the subject has the permission
	*
	* @example
	* ```ts
	* if (await client.permissions.check('document.edit')) {
	*   showEditButton();
	* }
	*
	* // With context
	* const allowed = await client.permissions.check('document.edit', {
	*   resource_id: 'doc-456',
	* });
	*
	* // For another user (the caller needs `authz:check`)
	* const userMay = await lumo.permissions.check('document.edit', undefined, {
	*   userId: '0192f0c4-6c1b-7d4e-9a51-2f1e8f6c3b20',
	* });
	* ```
	*/
	async check(permission, context, options) {
		const cacheKey = this.buildCacheKey("check", permission, context, options);
		if (this.cache) {
			const cached = this.cache.get(cacheKey);
			if (cached !== void 0) return cached;
		}
		const body = CheckPermissionRequestSchema.parse({
			permission,
			context,
			subject: toSubject(options)
		});
		const raw = await this.http.post(ROUTES["permissions.check"].path, body);
		const result = this.validate(CheckPermissionResponseSchema, raw);
		if (this.cache) this.cache.set(cacheKey, result.allowed);
		return result.allowed;
	}
	/**
	* Check a single permission and return the full response object.
	*/
	async checkDetailed(permission, context, options) {
		const body = CheckPermissionRequestSchema.parse({
			permission,
			context,
			subject: toSubject(options)
		});
		const raw = await this.http.post(ROUTES["permissions.check"].path, body);
		return this.validate(CheckPermissionResponseSchema, raw);
	}
	/**
	* Check multiple permissions in a single request.
	* Returns a map of `permission → boolean`.
	*
	* @param permissions  Array of permission slugs
	* @param context      Optional shared context for all checks
	*
	* @example
	* ```ts
	* const { results } = await client.permissions.checkBulk([
	*   'document.edit',
	*   'document.delete',
	*   'document.share',
	* ]);
	*
	* if (results['document.edit']) showEditButton();
	* if (results['document.delete']) showDeleteButton();
	* ```
	*/
	async checkBulk(permissions, context, options) {
		const body = CheckBulkRequestSchema.parse({
			permissions,
			context,
			subject: toSubject(options)
		});
		const raw = await this.http.post(ROUTES["permissions.checkBulk"].path, body);
		const result = this.validate(CheckBulkResponseSchema, raw);
		if (this.cache) for (const [perm, allowed] of Object.entries(result.results)) this.cache.set(this.buildCacheKey("check", perm, context, options), allowed);
		return result;
	}
	/**
	* Check if the user has **at least one** of the specified permissions (OR logic).
	*
	* @example
	* ```ts
	* const canAccess = await client.permissions.checkAny([
	*   'document.owner',
	*   'document.editor',
	*   'admin.all',
	* ]);
	* ```
	*/
	async checkAny(permissions, context, options) {
		const body = CheckMultipleRequestSchema.parse({
			permissions,
			context,
			subject: toSubject(options)
		});
		const raw = await this.http.post(ROUTES["permissions.checkAny"].path, body);
		return this.validate(CheckMultipleResponseSchema, raw).allowed;
	}
	/**
	* Check if the user has **all** of the specified permissions (AND logic).
	*
	* @example
	* ```ts
	* const canPublish = await client.permissions.checkAll([
	*   'document.edit',
	*   'document.publish',
	* ]);
	* ```
	*/
	async checkAll(permissions, context, options) {
		const body = CheckMultipleRequestSchema.parse({
			permissions,
			context,
			subject: toSubject(options)
		});
		const raw = await this.http.post(ROUTES["permissions.checkAll"].path, body);
		return this.validate(CheckMultipleResponseSchema, raw).allowed;
	}
	/**
	* Full-response variants for any/all checks.
	*/
	async checkAnyDetailed(permissions, context, options) {
		const body = CheckMultipleRequestSchema.parse({
			permissions,
			context,
			subject: toSubject(options)
		});
		const raw = await this.http.post(ROUTES["permissions.checkAny"].path, body);
		return this.validate(CheckMultipleResponseSchema, raw);
	}
	async checkAllDetailed(permissions, context, options) {
		const body = CheckMultipleRequestSchema.parse({
			permissions,
			context,
			subject: toSubject(options)
		});
		const raw = await this.http.post(ROUTES["permissions.checkAll"].path, body);
		return this.validate(CheckMultipleResponseSchema, raw);
	}
	/**
	* List all permissions granted to the authenticated user.
	* Returns permission objects including slug, description, and source.
	*
	* Needs a user access token that carries `authz:read` (or the blanket
	* `admin` scope). Organization API keys cannot hold that scope, so with an
	* API key this throws {@link LumoAuthPermissionDeniedError} whose
	* `requiredScopes` is `['authz:read']`.
	*
	* @example
	* ```ts
	* const { permissions } = await client.permissions.list();
	* const slugs = new Set(permissions.map(p => p.slug));
	*
	* if (slugs.has('settings.manage')) {
	*   showSettingsNav();
	* }
	* ```
	*/
	async list() {
		const raw = await this.http.get(ROUTES["permissions.list"].path);
		return this.validate(ListPermissionsResponseSchema, raw);
	}
	/**
	* Get a flat `Set<string>` of all permission slugs for the current user.
	* Convenience wrapper around `list()`; needs the same `authz:read` scope.
	*/
	async listSlugs() {
		const { permissions } = await this.list();
		return new Set(permissions.map((p) => p.slug));
	}
	/** Clear the permission cache. Call after role/group changes. */
	clearCache() {
		this.cache?.clear();
	}
	buildCacheKey(op, permission, context, options) {
		const subject = toSubject(options);
		const base = subject ? `${op}:${subject.type}:${subject.id}:${permission}` : `${op}:${permission}`;
		if (!context || Object.keys(context).length === 0) return base;
		return `${base}:${JSON.stringify(context)}`;
	}
	validate(schema, data) {
		try {
			return schema.parse(data);
		} catch (err) {
			throw new LumoAuthValidationError("Unexpected response from LumoAuth API", err && typeof err === "object" && "issues" in err ? err.issues : []);
		}
	}
};
var ZanzibarModule = class {
	constructor(http) {
		this.http = http;
	}
	/**
	* Check a Zanzibar relationship tuple.
	*
	* @param params.object   Resource being accessed (`namespace:id`, e.g. `"document:123"`)
	* @param params.relation Relation to check (e.g. `"viewer"`, `"editor"`, `"owner"`)
	* @param params.subject  Entity requesting access (`namespace:id` or `namespace:id#relation`)
	* @returns `true` if the relationship exists (directly or through inheritance)
	*
	* @example
	* ```ts
	* const canView = await client.zanzibar.check({
	*   object: 'document:q4-report',
	*   relation: 'viewer',
	*   subject: 'user:carol',
	* });
	* ```
	*/
	async check(params) {
		const validated = ZanzibarCheckRequestSchema.parse(params);
		const body = {
			object: validated.object,
			relation: validated.relation,
			subject: validated.subject
		};
		const raw = await this.http.post(ROUTES["zanzibar.check"].path, body);
		return this.validate(ZanzibarCheckResponseSchema, raw).allowed;
	}
	/**
	* Check a relationship and return the full response (includes echoed tuple).
	*/
	async checkDetailed(params) {
		const validated = ZanzibarCheckRequestSchema.parse(params);
		const body = {
			object: validated.object,
			relation: validated.relation,
			subject: validated.subject
		};
		const raw = await this.http.post(ROUTES["zanzibar.check"].path, body);
		return this.validate(ZanzibarCheckResponseSchema, raw);
	}
	/**
	* Expand `object#relation` into the full userset tree — every subject
	* that satisfies the relation, including the ones reached through
	* namespace rewrites.
	*
	* This is the inverse of {@link check}: `check` answers "does this one
	* subject have the relation", `expand` answers "who has it at all".
	*
	* Expansion always reveals other subjects, so the server requires the
	* oracle privilege (the `authz.check` permission or the `authz:check`
	* scope). There is no self-service variant — a token that can only
	* check itself gets a 403.
	*
	* @param params.object   Resource as `namespace:id` (e.g. `"document:123"`)
	* @param params.relation Relation to expand (e.g. `"viewer"`)
	* @returns The root node of the userset tree
	*
	* @example
	* ```ts
	* const tree = await client.zanzibar.expand({
	*   object: 'document:q4-report',
	*   relation: 'viewer',
	* });
	* // tree.type === 'union'
	* // tree.children?.[0].subjects === ['user:alice', 'team:eng#member']
	* ```
	*/
	async expand(params) {
		const validated = ZanzibarExpandRequestSchema.parse(params);
		const raw = await this.http.post(ROUTES["zanzibar.expand"].path, {
			object: validated.object,
			relation: validated.relation
		});
		return this.validate(ZanzibarExpandResponseSchema, raw).tree;
	}
	/**
	* Check if a user is a viewer of an object.
	*
	* @example
	* ```ts
	* if (await client.zanzibar.isViewer('document:readme', 'user:bob')) {
	*   showDocument();
	* }
	* ```
	*/
	async isViewer(object, subject) {
		return this.check({
			object,
			relation: "viewer",
			subject
		});
	}
	/**
	* Check if a user is an editor of an object.
	*/
	async isEditor(object, subject) {
		return this.check({
			object,
			relation: "editor",
			subject
		});
	}
	/**
	* Check if a user is an owner of an object.
	*/
	async isOwner(object, subject) {
		return this.check({
			object,
			relation: "owner",
			subject
		});
	}
	/**
	* Check if a user is a member of a group/org.
	*/
	async isMember(object, subject) {
		return this.check({
			object,
			relation: "member",
			subject
		});
	}
	/**
	* Check if a user is an admin of a resource.
	*/
	async isAdmin(object, subject) {
		return this.check({
			object,
			relation: "admin",
			subject
		});
	}
	validate(schema, data) {
		try {
			return schema.parse(data);
		} catch (err) {
			throw new LumoAuthValidationError("Unexpected response from LumoAuth API", err && typeof err === "object" && "issues" in err ? err.issues : []);
		}
	}
};
function toEnvironment(context) {
	if (!context) return void 0;
	const { resource: _resource, environment, ...rest } = context;
	const merged = {
		...environment ?? {},
		...rest
	};
	return Object.keys(merged).length > 0 ? merged : void 0;
}
var AbacModule = class {
	constructor(http, orgId) {
		this.http = http;
		this.orgId = orgId;
	}
	/**
	* ABAC is mounted org-scoped on the server
	* (`/orgs/{orgId}/api/v1/abac/...`). There is no unprefixed route, so
	* every call must carry the org. On a custom domain the transport
	* leaves the segment out, and the org is not needed.
	*/
	path(route, params = {}) {
		if (!this.orgId && !this.http.isCustomDomain) throw new Error("client.abac requires `orgId` — pass it to the LumoAuth constructor: new LumoAuth({ baseUrl, orgId, token })");
		return this.http.path(route, {
			orgId: this.orgId,
			...params
		});
	}
	/**
	* Evaluate ABAC policies for a single resource/action.
	*
	* @returns Full decision including matched policies and evaluation context
	*
	* @example
	* ```ts
	* const decision = await client.abac.check({
	*   resourceType: 'api',
	*   resourceId: 'internal-api-v1',
	*   action: 'read',
	* });
	*
	* console.log(decision.allowed);          // true
	* console.log(decision.reason);           // "Policy matched: Engineering API Access"
	* console.log(decision.matchedPolicies);  // [{ name: "...", effect: "allow", ... }]
	* ```
	*/
	async check(params) {
		const { resourceType, action, resourceId, context } = AbacCheckRequestSchema.parse(params);
		const body = {
			resourceType,
			action
		};
		if (resourceId !== void 0) body.resourceId = resourceId;
		const environment = toEnvironment(context);
		if (environment) body.environment = environment;
		const raw = await this.http.post(this.path("abac.check"), body);
		return this.validate(AbacCheckResponseSchema, raw);
	}
	/**
	* Shorthand — returns just `true`/`false`.
	*
	* @example
	* ```ts
	* if (await client.abac.isAllowed('document', 'read', 'doc-123')) {
	*   showDocument();
	* }
	* ```
	*/
	async isAllowed(resourceType, action, resourceId, context) {
		return (await this.check({
			resourceType,
			action,
			resourceId,
			context
		})).allowed;
	}
	/**
	* Check multiple resource/action pairs in a single request (max 100).
	* LumoAuth applies one environment (`context`) to every check in the call.
	*
	* @example
	* ```ts
	* const { results } = await client.abac.checkBulk({
	*   checks: [
	*     { resourceType: 'document', resourceId: 'doc-1', action: 'read' },
	*     { resourceType: 'document', resourceId: 'doc-2', action: 'write' },
	*     { resourceType: 'api', action: 'execute' },
	*   ],
	* });
	*
	* results.forEach(r => console.log(r.allowed, r.reason));
	* ```
	*/
	async checkBulk(params) {
		const parsed = AbacBulkCheckRequestSchema.parse(params);
		const body = { checks: parsed.checks ?? parsed.requests };
		const environment = toEnvironment(parsed.context);
		if (environment) body.environment = environment;
		const raw = await this.http.post(this.path("abac.checkBulk"), body);
		return this.validate(AbacBulkCheckResponseSchema, raw);
	}
	/**
	* Get all ABAC attributes for the currently authenticated user.
	* Includes built-in attributes (roles, groups, email, etc.) and custom attributes.
	*
	* @example
	* ```ts
	* const attrs = await client.abac.getMyAttributes();
	* console.log(attrs.department);       // "engineering"
	* console.log(attrs.clearance_level);  // 3
	* ```
	*/
	async getMyAttributes() {
		const raw = await this.http.get(this.path("abac.myAttributes"));
		return this.validate(AbacUserAttributesResponseSchema, raw);
	}
	/**
	* Set a specific attribute value for a user.
	*
	* @param userId         Target user ID
	* @param attributeSlug  Attribute slug (e.g. `"department"`)
	* @param value          Attribute value
	*
	* @example
	* ```ts
	* await client.abac.setUserAttribute('user-123', 'department', 'engineering');
	* await client.abac.setUserAttribute('user-123', 'clearance_level', 3);
	* ```
	*/
	async setUserAttribute(userId, attributeSlug, value) {
		await this.http.put(this.path("abac.setUserAttribute", {
			userId,
			attributeSlug
		}), { value });
	}
	/**
	* Get ABAC attributes for a specific resource.
	*
	* @example
	* ```ts
	* const attrs = await client.abac.getResourceAttributes('document', 'doc-123');
	* console.log(attrs.classification);  // "confidential"
	* ```
	*/
	async getResourceAttributes(resourceType, resourceId) {
		const raw = await this.http.get(this.path("abac.resourceAttributes", {
			resourceType,
			resourceId
		}));
		return this.validate(AbacResourceAttributesResponseSchema, raw);
	}
	/**
	* Set a specific attribute for a resource.
	*
	* @example
	* ```ts
	* await client.abac.setResourceAttribute('document', 'doc-123', 'classification', 'confidential');
	* await client.abac.setResourceAttribute('document', 'doc-123', 'sensitivity', 3);
	* ```
	*/
	async setResourceAttribute(resourceType, resourceId, attributeSlug, value) {
		await this.http.put(this.path("abac.setResourceAttribute", {
			resourceType,
			resourceId,
			attributeSlug
		}), { value });
	}
	/**
	* List available attribute definitions, optionally filtered by type.
	*
	* @param type  Filter by attribute type: `"user"`, `"resource"`, or `"environment"`
	*
	* @example
	* ```ts
	* const defs = await client.abac.getAttributeDefinitions('user');
	* defs.forEach(d => console.log(d.slug, d.dataType));
	* ```
	*/
	async getAttributeDefinitions(type) {
		const query = type ? `?type=${encodeURIComponent(type)}` : "";
		const raw = await this.http.get(`${this.path("abac.attributeDefinitions")}${query}`);
		const arr = Array.isArray(raw) ? raw : typeof raw === "object" && raw !== null && "data" in raw ? raw.data : raw;
		return this.validate(array(AbacAttributeDefinitionSchema), arr);
	}
	validate(schema, data) {
		try {
			return schema.parse(data);
		} catch (err) {
			throw new LumoAuthValidationError("Unexpected response from LumoAuth API", err && typeof err === "object" && "issues" in err ? err.issues : []);
		}
	}
};
var DPOP_SCHEME = "DPoP";
var DPOP_NONCE_HEADER = "DPoP-Nonce";
var USE_DPOP_NONCE = "use_dpop_nonce";
async function buildDpopHeaders(provider, input) {
	const { tokenType, ...proofInput } = input;
	if (!proofInput.accessToken) throw new Error("buildDpopHeaders needs an accessToken");
	if (tokenType != null && tokenType.toLowerCase() !== "DPoP".toLowerCase()) return { Authorization: `Bearer ${proofInput.accessToken}` };
	const proof = await provider.createProof(proofInput);
	return {
		Authorization: `${DPOP_SCHEME} ${proofInput.accessToken}`,
		DPoP: proof
	};
}
async function fetchWithDpop(fetchFn, url, init, provider, options = {}) {
	const method = (init.method ?? "GET").toUpperCase();
	let nonce;
	for (let attempt = 0;; attempt++) {
		const proof = await provider.createProof({
			method,
			url,
			accessToken: options.accessToken,
			nonce
		});
		const headers = plainHeaders(init.headers);
		headers.DPoP = proof;
		if (options.accessToken) headers.Authorization = `${DPOP_SCHEME} ${options.accessToken}`;
		const response = await fetchFn(url, {
			...init,
			method,
			headers
		});
		const fresh = response.headers?.get?.("DPoP-Nonce") ?? null;
		if (fresh) provider.setNonce?.(url, fresh);
		if (attempt === 0 && fresh && await wantsNonce(response)) {
			nonce = fresh;
			continue;
		}
		return response;
	}
}
function plainHeaders(headers) {
	const out = {};
	const add = (name, value) => {
		const lower = name.toLowerCase();
		if (lower === "authorization" || lower === "dpop") return;
		out[name] = value;
	};
	if (!headers) return out;
	if (typeof Headers !== "undefined" && headers instanceof Headers) headers.forEach((value, name) => add(name, value));
	else if (Array.isArray(headers)) for (const [name, value] of headers) add(name, value);
	else for (const [name, value] of Object.entries(headers)) add(name, value);
	return out;
}
async function wantsNonce(response) {
	if (response.status === 401) {
		const challenge = response.headers?.get?.("WWW-Authenticate") ?? "";
		return /use_dpop_nonce/i.test(challenge);
	}
	if (response.status === 400) try {
		return (await response.clone().json())?.error === USE_DPOP_NONCE;
	} catch {
		return false;
	}
	return false;
}
function dpopHtu(url) {
	const parsed = new URL(url);
	return `${parsed.origin}${parsed.pathname}`;
}
var ORGANIZATION_API_KEY_PREFIX = "lmk_";
var CREDENTIAL_HEADERS = [
	"authorization",
	"x-api-key",
	"dpop"
];
function withoutCredentialHeaders(headers) {
	const kept = {};
	for (const [name, value] of Object.entries(headers ?? {})) if (!CREDENTIAL_HEADERS.includes(name.toLowerCase())) kept[name] = value;
	return kept;
}
function basicAuthorization(username, password) {
	const bytes = new TextEncoder().encode(`${username}:${password}`);
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return `Basic ${btoa(binary)}`;
}
var HttpClient = class _HttpClient {
	constructor(config) {
		this.address = new LumoAuthAddress(config).required();
		this.baseUrl = this.address.baseUrl;
		this.timeout = config.timeout ?? 3e4;
		this.fetchFn = config.fetch ?? globalThis.fetch.bind(globalThis);
		this.defaultHeaders = config.headers ?? {};
		this.dpop = config.dpop;
		if (config.basic) {
			this.basic = basicAuthorization(config.basic.username, config.basic.password);
			this.dpop = void 0;
		}
		this.tokenProvider = _HttpClient.provider(config.token);
		this.apiKeyProvider = _HttpClient.provider(config.apiKey);
	}
	static provider(source) {
		if (typeof source === "function") return source;
		return () => source;
	}
	/**
	* The credential for one request. A bearer token wins over an API key;
	* an `lmk_` value always travels in `X-API-Key`. A DPoP-bound access
	* token (a `dpop` signer is configured) is returned as `dpopToken`, so
	* the request can carry the `DPoP` scheme and a proof.
	*/
	async credential() {
		if (this.basic) return { headers: { Authorization: this.basic } };
		const token = await this.tokenProvider();
		if (token) {
			if (token.startsWith("lmk_")) return { headers: { "X-API-Key": token } };
			if (this.dpop) return {
				headers: {},
				dpopToken: token
			};
			return { headers: { Authorization: `Bearer ${token}` } };
		}
		const apiKey = await this.apiKeyProvider();
		if (apiKey) return { headers: { "X-API-Key": apiKey } };
		throw new LumoAuthAuthenticationError("No access token or API key provided.");
	}
	/** `true` when the requests go to the organization's custom domain. */
	get isCustomDomain() {
		return this.address.isCustomDomain;
	}
	/**
	* The path of a registry route for this client: with the
	* `/orgs/{orgId}` segment on the platform host, without it on a custom
	* domain (where `orgId` is not needed).
	*/
	path(route, params = {}) {
		return this.address.path(route, params);
	}
	async get(path, signal) {
		return this.request({
			method: "GET",
			path,
			signal
		});
	}
	async post(path, body, signal, headers, options) {
		return this.request({
			method: "POST",
			path,
			body,
			signal,
			headers,
			...options
		});
	}
	async put(path, body, signal) {
		return this.request({
			method: "PUT",
			path,
			body,
			signal
		});
	}
	async delete(path, signal) {
		return this.request({
			method: "DELETE",
			path,
			signal
		});
	}
	async request(opts) {
		const credential = await this.credential();
		const url = `${this.baseUrl}${this.address.rawPath(opts.path)}`;
		const controller = new AbortController();
		const timeoutId = setTimeout(() => controller.abort(), this.timeout);
		if (opts.signal) opts.signal.addEventListener("abort", () => controller.abort());
		const headers = this.basic ? {
			"Content-Type": "application/json",
			Accept: "application/json",
			...withoutCredentialHeaders(this.defaultHeaders),
			...withoutCredentialHeaders(opts.headers),
			...credential.headers
		} : {
			...credential.headers,
			"Content-Type": "application/json",
			Accept: "application/json",
			...this.defaultHeaders,
			...opts.headers
		};
		try {
			const init = {
				method: opts.method,
				headers,
				body: opts.body != null ? JSON.stringify(opts.body) : void 0,
				signal: controller.signal
			};
			if (this.basic) init.redirect = "error";
			const response = this.dpop && credential.dpopToken ? await fetchWithDpop(this.fetchFn, url, init, this.dpop, { accessToken: credential.dpopToken }) : await this.fetchFn(url, init);
			clearTimeout(timeoutId);
			if (!response.ok) {
				const text = await response.text().catch(() => "");
				let parsedBody;
				try {
					parsedBody = JSON.parse(text);
				} catch {
					parsedBody = text;
				}
				const errorMessage = typeof parsedBody === "object" && parsedBody !== null && "error" in parsedBody ? String(parsedBody.error) : `LumoAuth API error: ${response.status} ${response.statusText}`;
				switch (response.status) {
					case 401: throw new LumoAuthAuthenticationError(void 0, parsedBody);
					case 403: throw new LumoAuthPermissionDeniedError(errorMessage, parsedBody);
					case 404: throw new LumoAuthNotFoundError(errorMessage, parsedBody);
					case 429: {
						const retryAfterRaw = response.headers?.get?.("Retry-After");
						throw new LumoAuthRateLimitError(errorMessage, retryAfterRaw != null && /^\d+$/.test(retryAfterRaw.trim()) ? Number(retryAfterRaw.trim()) : void 0, parsedBody);
					}
				}
				throw new LumoAuthApiError(errorMessage, typeof parsedBody === "object" && parsedBody !== null && "code" in parsedBody ? String(parsedBody.code) : "API_ERROR", response.status, parsedBody);
			}
			if (opts.expectStatus !== void 0 && response.status !== opts.expectStatus) throw new LumoAuthError(`LumoAuth answered ${opts.path} with status ${response.status}; the SDK reads only status ${opts.expectStatus}.`, "LUMOAUTH_ERROR");
			if (response.status === 204) return;
			return await response.json();
		} catch (error) {
			clearTimeout(timeoutId);
			if (error instanceof LumoAuthError) throw error;
			if (error instanceof DOMException && error.name === "AbortError") throw new LumoAuthNetworkError(`Request to ${opts.path} timed out after ${this.timeout}ms`, error);
			throw new LumoAuthNetworkError(`Network request to ${opts.path} failed: ${error instanceof Error ? error.message : String(error)}`, error);
		}
	}
};
var McpModule = class {
	constructor(config) {
		this.address = new LumoAuthAddress(config).required();
		this.token = config.token;
		this.fetchFn = config.fetch ?? globalThis.fetch.bind(globalThis);
		this.dpop = config.dpop;
		this.http = config.http ?? new HttpClient({
			baseUrl: config.baseUrl,
			customDomain: config.customDomain,
			orgId: config.orgId,
			token: config.token,
			fetch: config.fetch,
			dpop: config.dpop
		});
	}
	/**
	* Ask whether a verified caller may run one tool on an MCP server.
	*
	* Call it from the MCP server, with the MCP server's own
	* client-credentials token as this client's credential. That token needs
	* the `mcp:authorize` scope, and its client must be a tool authorizer of
	* the MCP server. Never pass the caller's token here.
	*
	* A deny comes back as `{ allowed: false }` and does not throw. Errors
	* (bad request, wrong token, missing scope, unknown server, rate limit)
	* throw the usual `LumoAuth*Error` classes.
	*
	* @throws LumoAuthValidationError before any request when the subject,
	*         server id or tool is not valid.
	*/
	async authorizeTool(options) {
		const { serverId, subject, tool, traceparent, signal } = options ?? {};
		if (!subject || subject.type !== "user" && subject.type !== "agent") throw new LumoAuthValidationError("MCP subject type must be \"user\" or \"agent\".", [{
			field: "subject.type",
			value: subject?.type
		}]);
		if (typeof subject.id !== "string" || subject.id === "") throw new LumoAuthValidationError("MCP subject id must not be empty.", [{
			field: "subject.id",
			value: subject.id
		}]);
		assertMcpName("serverId", serverId);
		assertMcpTool(tool);
		if (!this.address.hasOrganization) throw new LumoAuthConfigError("mcp requires `orgId` — pass it to the constructor config.");
		const path = this.address.path("mcp.authorizeTool", { serverId });
		const extraHeaders = traceparent ? { traceparent } : void 0;
		const body = await mcpDecision(() => this.http.post(path, {
			subject: {
				type: subject.type,
				id: subject.id
			},
			tool
		}, signal, extraHeaders));
		const sub = isObject(body.subject) ? body.subject : {};
		return {
			allowed: body.allowed === true,
			subject: {
				type: sub.type === "user" || sub.type === "agent" ? sub.type : subject.type,
				id: typeof sub.id === "string" ? sub.id : subject.id
			},
			resource: mcpResource(body.resource, serverId, tool)
		};
	}
	/**
	* Exchange the caller's token for one that names exactly one MCP server.
	*
	* The new token works only at that MCP server. LumoAuth's own API
	* rejects it. If the MCP server requires DPoP, configure a `dpop` signer:
	* the exchange then carries a DPoP proof and the token comes back
	* sender-constrained. Call `getTokenDetailed` to read `tokenType`
	* (`DPoP` or `Bearer`), and present the token with that scheme.
	*
	* @param serverId The registered Resource URI of the MCP server, which is
	*                 its RFC 8707 resource identifier
	*                 (e.g. `"https://mcp.example.com/mcp"`). It is sent in
	*                 `resource`. Plain http is accepted for localhost and
	*                 private hosts.
	* @returns The access token, with `aud` set to `serverId`.
	* @throws LumoAuthValidationError when `serverId` is not an absolute
	*         http(s) URL.
	*/
	async getToken(serverId) {
		const { accessToken } = await this.getTokenDetailed(serverId);
		return accessToken;
	}
	/** Like {@link getToken} but returns the full token response. */
	async getTokenDetailed(serverId) {
		if (!this.address.hasOrganization) throw new LumoAuthConfigError("mcp requires `orgId` — pass it to the constructor config.");
		assertMcpServerId(serverId);
		const subjectToken = await this.token();
		const url = this.address.url("oauth.token");
		const init = {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
				subject_token: subjectToken,
				subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
				resource: serverId,
				audience: serverId
			})
		};
		let res;
		try {
			res = this.dpop ? await fetchWithDpop(this.fetchFn, url, init, this.dpop) : await this.fetchFn(url, init);
		} catch (error) {
			throw new LumoAuthNetworkError(`MCP token exchange failed: ${error instanceof Error ? error.message : String(error)}`, error);
		}
		const body = await res.json().catch(() => ({}));
		if (!res.ok || typeof body.access_token !== "string") throw new LumoAuthApiError(typeof body.error_description === "string" ? body.error_description : `MCP token exchange failed for ${serverId} (HTTP ${res.status})`, typeof body.error === "string" ? body.error : "MCP_TOKEN_EXCHANGE_ERROR", res.status, body);
		return {
			accessToken: body.access_token,
			expiresIn: typeof body.expires_in === "number" ? body.expires_in : null,
			tokenType: typeof body.token_type === "string" ? body.token_type : null,
			scope: typeof body.scope === "string" ? body.scope : null
		};
	}
};
function assertMcpServerId(serverId) {
	let url = null;
	try {
		url = new URL(serverId);
	} catch {
		url = null;
	}
	if (!url || url.protocol !== "https:" && url.protocol !== "http:" || url.hash !== "" || serverId.includes("#")) throw new LumoAuthValidationError(`Invalid MCP server id "${serverId}": the MCP server id must be the server's https URL (its RFC 8707 resource identifier), e.g. https://mcp.example.com/mcp`, [{
		field: "serverId",
		value: serverId
	}]);
}
var MCP_TOOL_MAX_LENGTH = 80;
var MCP_FORBIDDEN_CHARS = /[\/:#*]/;
function isObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function assertMcpName(field, value) {
	const label = field === "serverId" ? "MCP server id" : "MCP tool name";
	if (typeof value !== "string" || value === "") throw new LumoAuthValidationError(`${label} must not be empty.`, [{
		field,
		value
	}]);
	if (MCP_FORBIDDEN_CHARS.test(value)) throw new LumoAuthValidationError(`${label} "${value}" must not contain "/", ":", "#" or "*".`, [{
		field,
		value
	}]);
}
function assertMcpTool(tool) {
	assertMcpName("tool", tool);
	if (tool.length > MCP_TOOL_MAX_LENGTH) throw new LumoAuthValidationError(`MCP tool name must be at most ${MCP_TOOL_MAX_LENGTH} characters.`, [{
		field: "tool",
		value: tool
	}]);
}
async function mcpDecision(send) {
	try {
		const body = await send();
		return isObject(body) ? body : {};
	} catch (error) {
		if (error instanceof LumoAuthApiError && error.statusCode === 403 && isObject(error.body) && error.body.allowed === false) return error.body;
		throw error;
	}
}
function mcpResource(raw, serverId, tool) {
	const r = isObject(raw) ? raw : {};
	return {
		type: typeof r.type === "string" ? r.type : "mcp_tool",
		id: typeof r.id === "string" ? r.id : `${serverId}/${tool}`
	};
}
var DEFAULT_POLL_INTERVAL_MS = 1500;
var DEFAULT_TIMEOUT_MS = 9e4;
var ApprovalsModule = class {
	constructor(http, orgId) {
		this.http = http;
		this.orgId = orgId;
	}
	/**
	* Send an approval request without waiting for the answer.
	*
	* - A push prompt went out: returns `status: 'pending'` and the
	*   approval `token`. Poll it with {@link wait} or {@link getStatus}.
	* - The server answered 202 (the user has no enrolled push device, or
	*   does not exist): returns `status: 'email_fallback_sent'` and
	*   `token: null`. The server emailed a notice with no approval link.
	*   Tell the user to check their email or to enrol a device.
	* - The server answered 428 (no device, and the email failed): throws
	*   {@link LumoAuthApprovalNotDeliveredError} with reason
	*   `no_enrolled_device`.
	*
	* A portal "test token" is refused with 403 `test_token_not_accepted`.
	*/
	async create(req) {
		let created;
		try {
			created = await this.http.post(this.http.path("approvals.create", { orgId: this.requireOrgId() }), {
				task_id: req.taskId,
				reason: req.reason,
				impact: req.impact ?? "medium",
				on_behalf_of: req.onBehalfOf,
				meta: req.meta ?? null
			});
		} catch (error) {
			if (error instanceof LumoAuthApiError && error.statusCode === 428) throw new LumoAuthApprovalNotDeliveredError(error.message, "no_enrolled_device", req.taskId, error.body);
			throw error;
		}
		const token = typeof created.approval_token === "string" && created.approval_token !== "" ? created.approval_token : null;
		const fallback = created.status === "email_fallback_sent" || token === null;
		return {
			status: fallback ? "email_fallback_sent" : "pending",
			token: fallback ? null : token,
			taskId: created.task_id ?? req.taskId,
			impact: created.impact ?? req.impact ?? "medium",
			expiresAt: created.expires_at ?? null,
			message: typeof created.message === "string" ? created.message : null
		};
	}
	/**
	* Request human approval for an agent action and wait for the user's
	* decision. Returns once approved/denied/expired, or after `timeoutMs`
	* (in which case `status` is whatever the server last reported —
	* usually `'pending'`).
	*
	* Throws {@link LumoAuthApprovalNotDeliveredError} when no prompt
	* reached the user: reason `email_fallback_sent` for a 202 reply (no
	* token, nothing is polled) and `no_enrolled_device` for a 428 reply.
	* Neither case is ever treated as approved.
	*
	* A portal "test token" is refused with 403 `test_token_not_accepted`.
	*/
	async require(req) {
		const created = await this.create(req);
		if (created.status === "email_fallback_sent" || created.token === null) throw new LumoAuthApprovalNotDeliveredError(created.message ?? "The user has no enrolled push device. The server emailed them a notice, so nobody can approve in this call.", "email_fallback_sent", created.taskId, created);
		return this.wait(created.token, {
			pollIntervalMs: req.pollIntervalMs,
			timeoutMs: req.timeoutMs
		});
	}
	/**
	* Fetch the current status of an approval request by its token.
	* Browser-safe: only reads state, never creates approvals.
	*/
	async getStatus(approvalToken) {
		return mapStatus(await this.http.get(this.http.path("approvals.status", {
			orgId: this.requireOrgId(),
			token: approvalToken
		})));
	}
	/**
	* Poll an approval request until it leaves `pending`, or the timeout
	* passes. Returns the last observed state either way.
	*/
	async wait(approvalToken, options = {}) {
		const interval = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
		const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
		while (Date.now() < deadline) {
			await sleep(interval);
			const status = await this.getStatus(approvalToken);
			if (status.status !== "pending") return status;
		}
		return this.getStatus(approvalToken);
	}
	requireOrgId() {
		if (!this.orgId && !this.http.isCustomDomain) throw new LumoAuthConfigError("approvals requires `orgId` — pass it to the constructor: new LumoAuth({ baseUrl, orgId, token })");
		return this.orgId;
	}
};
function mapStatus(s) {
	return {
		status: s.status,
		token: s.approval_token,
		taskId: s.task_id,
		impact: s.impact,
		reason: s.reason,
		respondedAt: s.responded_at,
		approvedBy: s.approved_by ? {
			userId: s.approved_by.user_id,
			email: typeof s.approved_by.email === "string" ? s.approved_by.email : null
		} : null
	};
}
function sleep(ms) {
	return new Promise((r) => setTimeout(r, ms));
}
var AgentsModule = class {
	constructor(http, orgId) {
		this.http = http;
		this.orgId = orgId;
		this.approvalsDelegate = null;
	}
	/**
	* Check whether the agent is authorised to perform `action`. Optimised
	* for LLM tool-calling patterns — use it as a preflight check before
	* executing a tool.
	*
	* `ip`, `userAgent`, `requestMethod` and `requestPath` in `context` always
	* describe the request LumoAuth received. A value you pass under one of
	* those names is kept under `pep` instead (the same rule as ABAC).
	*/
	async ask(action, context) {
		const body = { action };
		if (context) body.context = context;
		return this.http.post(this.http.path("agents.ask", { orgId: this.requireOrgId() }), body);
	}
	/** Convenience wrapper: `true` when `action` is allowed. */
	async isAllowed(action, context) {
		return (await this.ask(action, context)).allowed === true;
	}
	/**
	* Report the model tokens and cost that the agent used.
	*
	* LumoAuth does not see the agent's model calls, so token and cost
	* limits (`max_tokens_per_day`, `max_cost_per_month_usd`, …) count only
	* the usage reported here. Report after each model call, or batch a few.
	* The report is not a metered call and is accepted when the budget is
	* spent; `budget.exhausted` says whether it is. Agent credentials only.
	*/
	async reportUsage(report) {
		const tokens = report.tokens ?? 0;
		const costUsd = report.costUsd ?? 0;
		if (!Number.isInteger(tokens) || tokens < 0) throw new LumoAuthValidationError("tokens must be a non-negative integer", [{
			field: "tokens",
			value: tokens
		}]);
		if (typeof costUsd !== "number" || !Number.isFinite(costUsd) || costUsd < 0) throw new LumoAuthValidationError("costUsd must be a non-negative number", [{
			field: "costUsd",
			value: costUsd
		}]);
		if (tokens === 0 && costUsd === 0) throw new LumoAuthValidationError("report tokens or costUsd greater than zero", [{
			field: "tokens",
			value: tokens
		}, {
			field: "costUsd",
			value: costUsd
		}]);
		return this.http.post(this.http.path("agents.reportUsage", { orgId: this.requireOrgId() }), {
			tokens,
			cost_usd: costUsd
		});
	}
	/**
	* The agent's own identity, capabilities, and workspace (`GET /agents/me`).
	* A user access token without `authz:read` gets an empty `capabilities` list.
	*/
	async me() {
		return this.http.get(this.http.path("agents.me", { orgId: this.requireOrgId() }));
	}
	/**
	* Ask whether this agent may run one tool on a registered MCP server.
	* The request uses the agent's own credential.
	*
	* A deny comes back as `{ allowed: false }` and does not throw. An
	* unknown or inactive server throws `LumoAuthNotFoundError`. Other errors
	* throw the usual `LumoAuth*Error` classes.
	*
	* @param serverId The registered MCP server id (e.g.
	*                 `mcp_0123456789abcdef01234567`), not the Resource URI.
	* @param tool     The tool name.
	* @throws LumoAuthValidationError before any request when `serverId` or
	*         `tool` is not valid.
	*/
	async authorizeMcpTool(serverId, tool) {
		assertMcpName("serverId", serverId);
		assertMcpTool(tool);
		const path = this.http.path("agents.authorizeMcpTool", { orgId: this.requireOrgId() });
		const body = await mcpDecision(() => this.http.post(path, {
			server_id: serverId,
			tool
		}));
		return {
			allowed: body.allowed === true,
			agentId: typeof body.agent_id === "string" ? body.agent_id : "",
			resource: mcpResource(body.resource, serverId, tool)
		};
	}
	/** Alias for {@link me} (Python parity: `get_current_agent`). */
	async getCurrentAgent() {
		return this.me();
	}
	/** The agent's declared capability slugs. */
	async capabilities() {
		const info = await this.me();
		return Array.isArray(info.capabilities) ? info.capabilities : [];
	}
	/**
	* The agent's budget policy (may be empty when no policy is set).
	* Read from the OIDC UserInfo endpoint, which carries `budget_policy`
	* for agent principals.
	*/
	async budget() {
		const budget = (await this.http.get(this.http.path("oauth.userinfo", { orgId: this.requireOrgId() }))).budget_policy;
		return budget && typeof budget === "object" ? budget : {};
	}
	/**
	* Register (create or update) this agent in the organization directory.
	* Returns the registration response, including `agent_id`.
	*/
	async register(req) {
		const body = { name: req.name };
		if (req.clientId) body.client_id = req.clientId;
		if (req.description) body.description = req.description;
		if (req.capabilities) body.capabilities = req.capabilities;
		if (req.jwksUri) body.jwks_uri = req.jwksUri;
		return this.http.post(this.http.path("agents.register", { orgId: this.requireOrgId() }), body);
	}
	/**
	* @deprecated Moved to the `approvals` namespace — use
	* `approvals.require()` instead. This delegate will be removed
	* before 2.0.
	*/
	async requireApproval(req) {
		this.approvalsDelegate ?? (this.approvalsDelegate = new ApprovalsModule(this.http, this.orgId));
		return this.approvalsDelegate.require(req);
	}
	requireOrgId() {
		if (!this.orgId && !this.http.isCustomDomain) throw new LumoAuthConfigError("agents requires `orgId` — pass it to the constructor: new LumoAuth({ baseUrl, orgId, token })");
		return this.orgId;
	}
};
var AgentModule = AgentsModule;
var TOKEN_EXCHANGE_GRANT = "urn:ietf:params:oauth:grant-type:token-exchange";
var TOKEN_TYPES = {
	ACCESS_TOKEN: "urn:ietf:params:oauth:token-type:access_token",
	JWT: "urn:ietf:params:oauth:token-type:jwt",
	ID_TOKEN: "urn:ietf:params:oauth:token-type:id_token",
	REFRESH_TOKEN: "urn:ietf:params:oauth:token-type:refresh_token"
};
var ACCESS_TOKEN_TYPE = TOKEN_TYPES.ACCESS_TOKEN;
var MAX_DELEGATION_DEPTH = 3;
var DelegationModule = class {
	constructor(config) {
		/** User consent tokens, keyed by session id. */
		this.userTokens = /* @__PURE__ */ new Map();
		/** Cached delegated tokens, keyed by session id. */
		this.delegatedTokens = /* @__PURE__ */ new Map();
		this.address = new LumoAuthAddress(config).required();
		this.clientId = config.clientId;
		this.clientSecret = config.clientSecret ?? "";
		this.redirectUri = config.redirectUri ?? "";
		this.agentToken = config.agentToken;
		this.fetchFn = config.fetch ?? globalThis.fetch.bind(globalThis);
		this.dpop = config.dpop;
	}
	/**
	* Generate a URL where the user can grant the agent permission to act
	* on their behalf. Redirect the user there; after consent they come
	* back to `redirectUri` with an authorization code. Without `scopes`
	* it asks for `documents:read`.
	*/
	getConsentUrl(sessionId, scopes, state) {
		if (!this.redirectUri) throw new LumoAuthConfigError("redirectUri is required for the consent flow — pass it to the delegation config.");
		const params = new URLSearchParams({
			response_type: "code",
			client_id: this.clientId,
			redirect_uri: this.redirectUri,
			scope: (scopes ?? ["documents:read"]).join(" "),
			state: state ?? `session:${sessionId}`,
			prompt: "consent",
			access_type: "offline"
		});
		return `${this.authorizeUrl()}?${params.toString()}`;
	}
	/**
	* Exchange an authorization code from the consent callback for user
	* tokens. Returns `true` on success, `false` when the server rejects
	* the code (Python parity).
	*/
	async handleConsentCallback(sessionId, authorizationCode) {
		const res = await this.postForm(this.tokenUrl(), {
			grant_type: "authorization_code",
			code: authorizationCode,
			redirect_uri: this.redirectUri,
			client_id: this.clientId,
			client_secret: this.clientSecret
		});
		if (!res.ok) return false;
		const body = await res.json();
		this.userTokens.set(sessionId, {
			accessToken: body.access_token,
			refreshToken: body.refresh_token ?? null,
			expiresAt: Date.now() + (body.expires_in ?? 3600) * 1e3,
			scopes: (body.scope ?? "").split(" ").filter(Boolean)
		});
		return true;
	}
	/**
	* Register a pre-existing user access token for delegation — for when
	* you already hold a user token from an existing OAuth session.
	*/
	setUserToken(sessionId, accessToken) {
		this.userTokens.set(sessionId, {
			accessToken,
			refreshToken: null,
			expiresAt: 0,
			scopes: []
		});
	}
	/**
	* Perform an RFC 8693 token exchange: user token (subject) + agent
	* token (actor) → delegated token carrying an `act` claim.
	*/
	async exchange(sessionId, scopes, types = {}) {
		const user = await this.ensureUserToken(sessionId);
		const actorToken = await this.agentToken();
		const form = {
			grant_type: TOKEN_EXCHANGE_GRANT,
			subject_token: user.accessToken,
			subject_token_type: types.subjectTokenType ?? ACCESS_TOKEN_TYPE,
			actor_token: actorToken,
			actor_token_type: types.actorTokenType ?? ACCESS_TOKEN_TYPE
		};
		if (scopes?.length) form.scope = scopes.join(" ");
		if (types.resource) form.resource = types.resource;
		const token = await this.performExchange(form, "Token exchange");
		this.delegatedTokens.set(sessionId, token);
		return token;
	}
	/**
	* Make an API request using the session's delegated token (obtained
	* automatically via `exchange()` when not yet cached). Returns the raw
	* `fetch` Response.
	*/
	async request(sessionId, method, endpoint, options = {}) {
		let token = this.delegatedTokens.get(sessionId);
		if (!token) token = await this.exchange(sessionId);
		const url = endpoint.startsWith("http") ? endpoint : `${this.address.baseUrl}${this.address.rawPath(endpoint)}`;
		const init = {
			method: method.toUpperCase(),
			headers: {
				Authorization: `${this.dpop ? DPOP_SCHEME : "Bearer"} ${token}`,
				...options.body != null ? { "Content-Type": "application/json" } : {},
				...options.headers ?? {}
			},
			body: options.body != null ? JSON.stringify(options.body) : void 0
		};
		try {
			return this.dpop ? await fetchWithDpop(this.fetchFn, url, init, this.dpop, { accessToken: token }) : await this.fetchFn(url, init);
		} catch (error) {
			throw new LumoAuthNetworkError(`Delegated request to ${endpoint} failed: ${error instanceof Error ? error.message : String(error)}`, error);
		}
	}
	/**
	* Create a nested delegation token for a sub-agent — the chain
	* **user → this agent → sub-agent**. LumoAuth enforces a maximum
	* depth of {@link MAX_DELEGATION_DEPTH}.
	*/
	async delegateToSubAgent(sessionId, subAgentToken, scopes, types = {}) {
		let ourToken = this.delegatedTokens.get(sessionId);
		if (!ourToken) ourToken = await this.exchange(sessionId);
		const form = {
			grant_type: TOKEN_EXCHANGE_GRANT,
			subject_token: ourToken,
			subject_token_type: types.subjectTokenType ?? ACCESS_TOKEN_TYPE,
			actor_token: subAgentToken,
			actor_token_type: types.actorTokenType ?? ACCESS_TOKEN_TYPE
		};
		if (scopes?.length) form.scope = scopes.join(" ");
		if (types.resource) form.resource = types.resource;
		return this.performExchange(form, "Nested delegation");
	}
	/**
	* Decode a delegated JWT (WITHOUT signature verification — display /
	* debugging only) and return the actor chain, outermost-first.
	*/
	static parseActorChain(token) {
		const payload = decodeJwtPayload(token);
		if (!payload) return [];
		const actors = [];
		let act = payload.act;
		while (act && typeof act === "object") {
			if (typeof act.sub === "string") actors.push(act.sub);
			act = act.act;
		}
		return actors;
	}
	/** Extract the `sub` (subject) from a JWT, or `null` if undecodable. */
	static getSubject(token) {
		const payload = decodeJwtPayload(token);
		return payload && typeof payload.sub === "string" ? payload.sub : null;
	}
	/**
	* Revoke the delegation for a session: best-effort refresh-token
	* revocation at the server, then clear local state. Returns `true`
	* (revocation never throws — the local state is going away regardless).
	*/
	async revoke(sessionId) {
		const user = this.userTokens.get(sessionId);
		if (user?.refreshToken) try {
			await this.postForm(this.address.url("oauth.revoke"), {
				token: user.refreshToken,
				token_type_hint: "refresh_token",
				client_id: this.clientId,
				client_secret: this.clientSecret
			});
		} catch {}
		this.userTokens.delete(sessionId);
		this.delegatedTokens.delete(sessionId);
		return true;
	}
	/** Revoke all active delegation sessions. */
	async revokeAll() {
		for (const sessionId of [...this.userTokens.keys()]) await this.revoke(sessionId);
	}
	/** Session IDs with active delegations. */
	get activeSessions() {
		return [...this.userTokens.keys()];
	}
	/** Whether a delegated token exists for `sessionId`. */
	hasDelegation(sessionId) {
		return this.delegatedTokens.has(sessionId);
	}
	tokenUrl() {
		this.requireOrgId();
		return this.address.url("oauth.token");
	}
	authorizeUrl() {
		this.requireOrgId();
		return this.address.url("oauth.authorize");
	}
	/** Delegation endpoints are org-scoped: they need the slug, or a custom domain. */
	requireOrgId() {
		if (!this.address.hasOrganization) throw new LumoAuthConfigError("delegation requires `orgId` — pass it to the constructor config.");
	}
	async performExchange(form, label) {
		const res = await this.postForm(this.tokenUrl(), form, this.dpop);
		if (res.ok) return (await res.json()).access_token;
		let errorBody = {};
		try {
			errorBody = await res.json();
		} catch {}
		if (res.status === 403) {
			if (errorBody.error === "delegation_depth_exceeded") throw new LumoAuthPermissionDeniedError(`Delegation chain too deep (max depth: ${errorBody.max_depth ?? 3})`, errorBody);
			throw new LumoAuthPermissionDeniedError(`${label} forbidden \u2014 the agent may not be allowed to act on behalf of users: ${errorBody.error_description ?? errorBody.error ?? res.statusText}`, errorBody);
		}
		throw new LumoAuthApiError(`${label} failed (HTTP ${res.status}): ${errorBody.error_description ?? errorBody.error ?? res.statusText}`, typeof errorBody.error === "string" ? errorBody.error : "TOKEN_EXCHANGE_ERROR", res.status, errorBody);
	}
	async ensureUserToken(sessionId) {
		let user = this.userTokens.get(sessionId);
		if (!user) throw new LumoAuthConfigError(`No user token for session '${sessionId}'. Complete the consent flow first (getConsentUrl \u2192 handleConsentCallback) or register a token with setUserToken().`);
		if (user.expiresAt && Date.now() >= user.expiresAt && user.refreshToken) {
			await this.refreshUserToken(sessionId, user);
			user = this.userTokens.get(sessionId);
		}
		return user;
	}
	async refreshUserToken(sessionId, user) {
		const res = await this.postForm(this.tokenUrl(), {
			grant_type: "refresh_token",
			refresh_token: user.refreshToken ?? "",
			client_id: this.clientId,
			client_secret: this.clientSecret
		});
		if (!res.ok) return;
		const body = await res.json();
		this.userTokens.set(sessionId, {
			accessToken: body.access_token,
			refreshToken: body.refresh_token ?? user.refreshToken,
			expiresAt: Date.now() + (body.expires_in ?? 3600) * 1e3,
			scopes: (body.scope ?? "").split(" ").filter(Boolean)
		});
		this.delegatedTokens.delete(sessionId);
	}
	async postForm(url, form, dpop) {
		const init = {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams(form)
		};
		try {
			return dpop ? await fetchWithDpop(this.fetchFn, url, init, dpop) : await this.fetchFn(url, init);
		} catch (error) {
			throw new LumoAuthNetworkError(`Request to ${url} failed: ${error instanceof Error ? error.message : String(error)}`, error);
		}
	}
};
function decodeJwtPayload(token) {
	const parts = token.split(".");
	if (parts.length < 2) return null;
	try {
		const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
		const padded = b64 + "=".repeat((4 - b64.length % 4) % 4);
		const json = typeof atob === "function" ? atob(padded) : Buffer.from(padded, "base64").toString("utf8");
		const payload = JSON.parse(typeof atob === "function" ? decodeURIComponent(Array.from(json, (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join("")) : json);
		return payload && typeof payload === "object" ? payload : null;
	} catch {
		return null;
	}
}
var JIT_MAX_TTL = 900;
var JitModule = class {
	constructor(http, orgId) {
		this.http = http;
		this.orgId = orgId;
		/** The current ephemeral task id, set by {@link createTask}. */
		this.taskId = null;
		/** CAEP session id for the current task, when the server issued one. */
		this.caepSessionId = null;
	}
	/**
	* Create an ephemeral task (isolated sub-identity). The returned
	* `taskId` also becomes the module's current task.
	*/
	async createTask(options = {}) {
		const body = {};
		if (options.name) body.name = options.name;
		if (options.type) body.type = options.type;
		if (options.onBehalfOf) body.on_behalf_of = options.onBehalfOf;
		const data = await this.http.post(this.http.path("jit.createTask", { orgId: this.requireOrgId() }), body);
		this.taskId = String(data.task_id);
		this.caepSessionId = typeof data.caep_session_id === "string" ? data.caep_session_id : null;
		return {
			...data,
			taskId: this.taskId,
			caepSessionId: this.caepSessionId,
			expiresAt: typeof data.expires_at === "string" ? data.expires_at : null
		};
	}
	/**
	* Complete a task and revoke all associated JIT tokens. Defaults to the
	* current task; safe to call when no task exists.
	*/
	async completeTask(taskId) {
		const tid = taskId ?? this.taskId;
		if (!tid) return true;
		try {
			await this.http.post(this.http.path("jit.completeTask", {
				orgId: this.requireOrgId(),
				taskId: tid
			}));
			return true;
		} finally {
			if (tid === this.taskId) {
				this.taskId = null;
				this.caepSessionId = null;
			}
		}
	}
	/**
	* Evaluate and close a task with an outcome (`completed` / `failed` /
	* `cancelled`) plus optional audit notes.
	*/
	async evaluateTask(taskId, options = {}) {
		const tid = taskId ?? this.taskId;
		if (!tid) throw new LumoAuthConfigError("No active task — call createTask() first.");
		const body = { result: options.result ?? "completed" };
		if (options.notes) body.notes = options.notes;
		return this.http.post(this.http.path("jit.evaluateTask", {
			orgId: this.requireOrgId(),
			taskId: tid
		}), body);
	}
	/**
	* Request a JIT permission using RFC 9396 authorization details.
	*
	* Low-risk requests are auto-approved. High-risk requests enter a
	* human-in-the-loop flow; with `waitForApproval` (the default) this
	* polls until the request resolves or `pollTimeoutMs` passes — the
	* last observed state is returned either way.
	*/
	async requestPermission(authorizationDetails, options = {}) {
		const tid = options.taskId ?? this.taskId;
		if (!tid) throw new LumoAuthConfigError("No active task — call createTask() first.");
		const body = {
			task_id: tid,
			authorization_details: authorizationDetails,
			requested_ttl: Math.min(options.ttl ?? 300, 900)
		};
		if (options.justification) body.justification = options.justification;
		let result = await this.http.post(this.http.path("jit.request", { orgId: this.requireOrgId() }), body);
		if (result.status === "pending" && (options.waitForApproval ?? true)) result = await this.pollStatus(result, options.pollIntervalMs ?? 5e3, options.pollTimeoutMs ?? 3e5);
		return result;
	}
	/** Fetch the current status of a permission request. */
	async getRequestStatus(requestId) {
		return this.http.get(this.http.path("jit.requestStatus", {
			orgId: this.requireOrgId(),
			requestId
		}));
	}
	/**
	* Exchange an approved permission request for a short-lived JIT token.
	*/
	async getToken(requestId) {
		return (await this.http.post(this.http.path("jit.token", {
			orgId: this.requireOrgId(),
			requestId
		}))).access_token;
	}
	/**
	* List pending HITL approval requests. This is the human reviewer's view:
	* it needs a browser session or a user access token with the
	* `jit:approve` scope, never an agent or JIT token.
	*/
	async listPendingRequests() {
		const data = await this.http.get(this.http.path("jit.pending", { orgId: this.requireOrgId() }));
		if (Array.isArray(data)) return data;
		if (data && typeof data === "object") {
			const body = data;
			for (const key of [
				"data",
				"pending_requests",
				"requests"
			]) if (Array.isArray(body[key])) return body[key];
		}
		return [];
	}
	async pollStatus(initial, intervalMs, timeoutMs) {
		const deadline = Date.now() + timeoutMs;
		while (Date.now() < deadline) {
			await sleep2(intervalMs);
			const result = await this.getRequestStatus(initial.request_id);
			if (result.status !== "pending") return result;
		}
		return initial;
	}
	requireOrgId() {
		if (!this.orgId && !this.http.isCustomDomain) throw new LumoAuthConfigError("jit requires `orgId` — pass it to the constructor config.");
		return this.orgId;
	}
};
function sleep2(ms) {
	return new Promise((r) => setTimeout(r, ms));
}
var POPPY_FORWARDED_HEADERS = [
	"poppy-session",
	"poppy-version",
	"poppy-extensions",
	"authorization",
	"dpop"
];
var MISSING_CREDENTIALS = "poppy requires `clientId` and `clientSecret`: the credentials of a confidential application of your organization whose allowed scopes include `poppy:verify`. Pass them to the constructor config.";
var PoppyModule = class {
	constructor(config) {
		this.http = null;
		if (typeof window !== "undefined" && typeof window.document !== "undefined") throw new LumoAuthConfigError("The poppy namespace is server-only and was constructed in a browser. It authenticates with a client secret, which must never ship to the client.");
		new LumoAuthAddress(config);
		this.config = config;
	}
	/**
	* Ask LumoAuth who a request from a personal agent is from.
	*
	* Pass the request as you received it. Only the protocol's headers are
	* sent to LumoAuth, so a cookie or an API key of the request never leaves
	* your server.
	*
	* The result has `active: true` for a verified request. For a refused
	* request it has `active: false` and the `response` that the personal
	* agent must get, unchanged (see {@link buildPoppyRelay}). A refusal does
	* not throw.
	*
	* Every other outcome throws and is about your own application: a wrong
	* client secret (`LumoAuthAuthenticationError`), a missing `poppy:verify`
	* scope (`LumoAuthPermissionDeniedError`), the protocol switched off
	* (`LumoAuthNotFoundError`), your own rate limit
	* (`LumoAuthRateLimitError`), or an answer that the SDK cannot read
	* (`LumoAuthError`). Never relay such an error to the personal agent.
	*/
	async verifyRequest(request, options = {}) {
		if (!isObject2(request)) throw invalid("The request must be an object with `method`, `url` and `headers`.", "request");
		const url = publicUrl(request.url);
		const body = verifyBody(request.method, url, request.headers, options);
		return readVerification(await this.call("poppy.verifyRequest", body, options?.signal));
	}
	/**
	* Look up a Session when the personal agent sent no request, for example
	* on each page request of a browser that joined the Session.
	*
	* An unknown Session is a result with `status: 'unknown'`, not an error.
	*
	* @param personalAgent The `clientId` of the personal agent, as the
	*                      verification result gave it.
	* @param sid           The Session ID (`session.sid` of the result).
	*/
	async getSessionStatus(personalAgent, sid) {
		const body = sessionBody(personalAgent, sid);
		const answer = await this.call("poppy.getSessionStatus", body);
		if (!isObject2(answer) || answer.status !== "active" && answer.status !== "ended" && answer.status !== "unknown" || typeof answer.signed_in !== "boolean") throw unreadable("the Session status has no known `status` or no `signed_in`");
		return {
			status: answer.status,
			userId: stringOrNull(answer.user_id),
			agentId: stringOrNull(answer.agent_id),
			account: stringOrNull(answer.account),
			signedIn: answer.signed_in,
			lastSeenAt: stringOrNull(answer.last_seen_at)
		};
	}
	/**
	* End a Session. Later requests with its `sid` are refused with
	* `session_ended`, and the personal agent starts a new Session. The user
	* stays signed in.
	*
	* @returns `{ ended: true }`, or `{ ended: false }` when the Session had
	*          ended before.
	* @throws LumoAuthNotFoundError for an unknown Session.
	*/
	async endSession(personalAgent, sid) {
		const body = sessionBody(personalAgent, sid);
		const answer = await this.call("poppy.endSession", body);
		if (!isObject2(answer) || typeof answer.ended !== "boolean") throw unreadable("the answer has no boolean `ended`");
		return { ended: answer.ended };
	}
	/** The transport, with the application's credentials. Throws before any request when they are missing. */
	client() {
		if (this.http) return this.http;
		const { baseUrl, orgId, customDomain, clientId, clientSecret, timeout, fetch, headers } = this.config;
		if (!clientId || !clientSecret) throw new LumoAuthConfigError(MISSING_CREDENTIALS);
		if (clientId.includes(":")) throw new LumoAuthConfigError("poppy cannot send a `clientId` that contains \":\" with HTTP Basic. Use the client id of a confidential application of your organization.");
		const address = new LumoAuthAddress({
			baseUrl,
			orgId,
			customDomain
		});
		if (address.baseUrl === "") throw new LumoAuthConfigError("poppy requires `baseUrl`, or `customDomain` for an organization on its own domain — pass it to the constructor config.");
		if (!address.hasOrganization) throw new LumoAuthConfigError("poppy requires `orgId` — pass it to the constructor config.");
		this.http = new HttpClient({
			baseUrl,
			customDomain,
			orgId,
			basic: {
				username: clientId,
				password: clientSecret
			},
			timeout,
			fetch,
			headers
		});
		return this.http;
	}
	async call(route, body, signal) {
		const http = this.client();
		const path = http.path(route, { orgId: this.config.orgId ?? "" });
		try {
			return await http.post(path, body, signal, void 0, { expectStatus: 200 });
		} catch (error) {
			if (error instanceof LumoAuthAuthenticationError) throw new LumoAuthAuthenticationError("LumoAuth did not accept the client id and client secret. Use the credentials of a confidential application of this organization.", error.body);
			if (error instanceof LumoAuthPermissionDeniedError) throw new LumoAuthPermissionDeniedError(errorDescription(error.body) ?? "The application may not verify Session headers. Add the `poppy:verify` scope to its allowed scopes.", error.body);
			throw error;
		}
	}
};
function buildPoppyVerifyBody(input, options = {}) {
	if (!isObject2(input)) throw invalid("The input must be an object with `publicOrigin`, `method`, `target` and `headers`.", "input");
	const origin = normalizePoppyPublicOrigin(input.publicOrigin);
	return verifyBody(input.method, origin + rawPath(input.target), input.headers, options);
}
function normalizePoppyPublicOrigin(publicOrigin) {
	const hint = "Set `publicOrigin` to the address that personal agents call, for example https://shop.example.com. Take it from configuration, never from the Host header.";
	if (typeof publicOrigin !== "string" || publicOrigin.trim() === "") throw new LumoAuthConfigError(`publicOrigin is required. ${hint}`);
	const value = publicOrigin.trim();
	let url = null;
	try {
		url = new URL(value);
	} catch {
		url = null;
	}
	if (!url || url.protocol !== "https:" && url.protocol !== "http:" || url.username !== "" || url.password !== "" || /[?#]/.test(value)) throw new LumoAuthConfigError(`publicOrigin must be an absolute http(s) address without credentials, query or fragment. ${hint}`);
	return value.replace(/\/+$/, "");
}
function buildPoppyRelay(refusal) {
	if (!isObject2(refusal) || refusal.active !== false || !isObject2(refusal.response)) throw invalid("Only a refused verification (`active: false`) can be relayed.", "refusal");
	const { status, headers, body } = refusal.response;
	const relayed = {};
	for (const [name, value] of Object.entries(headers ?? {})) if (name.toLowerCase() !== "content-type") relayed[name] = value;
	if (body === null || body === void 0) return {
		status,
		headers: relayed,
		body: null
	};
	relayed["Content-Type"] = "application/json";
	return {
		status,
		headers: relayed,
		body: JSON.stringify(body)
	};
}
function isObject2(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function invalid(message, field) {
	return new LumoAuthValidationError(message, [{ field }]);
}
function unreadable(what) {
	return new LumoAuthError(`LumoAuth sent an answer that the SDK cannot read (${what}). The request is not verified.`, "LUMOAUTH_ERROR");
}
function errorDescription(body) {
	return isObject2(body) && typeof body.error_description === "string" && body.error_description !== "" ? body.error_description : void 0;
}
function stringOrNull(value) {
	return typeof value === "string" ? value : null;
}
function verifyBody(method, url, headers, options) {
	if (typeof method !== "string" || method.trim() === "") throw invalid("The request method must not be empty.", "method");
	const body = {
		method: method.trim().toUpperCase(),
		url,
		headers: forwardedHeaders(headers)
	};
	const scope = scopeString(options?.requiredScope);
	if (scope !== "") body.required_scope = scope;
	const resource = options?.resource;
	if (resource !== void 0 && resource !== null && resource !== "") {
		if (typeof resource !== "string") throw invalid("`resource` must be a string: the resource identifier of your service.", "resource");
		body.resource = resource;
	}
	if (options?.allowReplay === true) body.allow_replay = true;
	return body;
}
function scopeString(value) {
	if (value === void 0 || value === null) return "";
	const items = typeof value === "string" ? [value] : Array.isArray(value) ? value : [null];
	const scopes = [];
	for (const item of items) {
		if (typeof item !== "string") throw invalid("`requiredScope` must be a space-separated string or a list of scope names.", "requiredScope");
		scopes.push(...item.split(/\s+/).filter((scope) => scope !== ""));
	}
	return scopes.join(" ");
}
function rawPath(target) {
	let path = typeof target === "string" ? target : "";
	const authority = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*/.exec(path);
	if (authority) path = path.slice(authority[0].length);
	const end = path.search(/[?#]/);
	if (end !== -1) path = path.slice(0, end);
	return path.startsWith("/") ? path : `/${path}`;
}
function publicUrl(value) {
	if (typeof value !== "string" || !/^https?:\/\/[^/?#]/i.test(value.trim())) throw invalid("The request `url` must be the absolute public address that the personal agent called, for example https://shop.example.com/api/orders.", "url");
	let url = value.trim();
	const end = url.search(/[?#]/);
	if (end !== -1) url = url.slice(0, end);
	return /^https?:\/\/[^/]*$/i.test(url) ? `${url}/` : url;
}
function forwardedHeaders(headers) {
	const found = /* @__PURE__ */ new Map();
	const add = (name, value) => {
		if (typeof name !== "string") return;
		const key = name.toLowerCase();
		if (!POPPY_FORWARDED_HEADERS.includes(key)) return;
		const values = Array.isArray(value) ? value : [value];
		for (const one of values) {
			if (typeof one !== "string" || one === "") continue;
			const list = found.get(key);
			if (list) list.push(one);
			else found.set(key, [one]);
		}
	};
	if (headers !== void 0 && headers !== null) {
		if (typeof headers.forEach === "function" && typeof headers.get === "function") headers.forEach((value, name) => add(name, value));
		else if (typeof headers[Symbol.iterator] === "function") {
			for (const pair of headers) if (Array.isArray(pair)) add(pair[0], pair[1]);
		} else if (typeof headers === "object") for (const [name, value] of Object.entries(headers)) add(name, value);
	}
	const out = {};
	for (const name of POPPY_FORWARDED_HEADERS) {
		const values = found.get(name);
		if (values) out[name] = values.join(", ");
	}
	return out;
}
function sessionBody(personalAgent, sid) {
	if (typeof personalAgent !== "string" || personalAgent === "") throw invalid("`personalAgent` must not be empty: the client id of the personal agent.", "personalAgent");
	if (typeof sid !== "string" || sid === "") throw invalid("`sid` must not be empty: the Session ID.", "sid");
	return {
		personal_agent: personalAgent,
		sid
	};
}
function readVerification(answer) {
	if (!isObject2(answer) || typeof answer.active !== "boolean") throw unreadable("`active` is missing or not a boolean");
	return answer.active ? readVerified(answer) : readRefused(answer);
}
function readVerified(answer) {
	const session = answer.session;
	if (!isObject2(session) || typeof session.id !== "number" || !Number.isSafeInteger(session.id) || typeof session.sid !== "string" || session.sid === "") throw unreadable("a verified answer has no Session");
	if (typeof answer.client_id !== "string" || answer.client_id === "") throw unreadable("a verified answer has no `client_id`");
	if (typeof answer.user_id !== "string" || answer.user_id === "") throw unreadable("a verified answer has no `user_id`");
	const account = readAccount(answer.account);
	if (typeof answer.signed_in !== "boolean" || answer.signed_in !== (account !== null)) throw unreadable("`signed_in` and `account` do not agree");
	const extensions = {};
	if (isObject2(answer.extensions)) {
		for (const [name, version] of Object.entries(answer.extensions)) if (typeof version === "string") extensions[name] = version;
	}
	return {
		active: true,
		clientId: answer.client_id,
		clientName: typeof answer.client_name === "string" ? answer.client_name : "",
		userId: answer.user_id,
		agentId: stringOrNull(answer.agent_id),
		session: {
			id: session.id,
			sid: session.sid,
			isNew: session.new === true,
			startedAt: typeof session.started_at === "string" ? session.started_at : ""
		},
		signedIn: account !== null,
		account,
		version: typeof answer.version === "string" ? answer.version : "",
		extensions
	};
}
function readAccount(raw) {
	if (raw === null || raw === void 0) return null;
	if (!isObject2(raw) || typeof raw.sub !== "string" || raw.sub === "") throw unreadable("the account of a verified answer has no `sub`");
	const scope = typeof raw.scope === "string" ? raw.scope : "";
	const aud = Array.isArray(raw.aud) ? raw.aud : typeof raw.aud === "string" ? [raw.aud] : [];
	return {
		sub: raw.sub,
		scope,
		scopes: scope.split(" ").filter((one) => one !== ""),
		aud: aud.filter((one) => typeof one === "string"),
		exp: typeof raw.exp === "number" && Number.isSafeInteger(raw.exp) ? raw.exp : null,
		tokenType: typeof raw.token_type === "string" ? raw.token_type : "Bearer"
	};
}
function readRefused(answer) {
	if (typeof answer.error !== "string" || answer.error === "") throw unreadable("a refusal has no `error`");
	const response = answer.response;
	if (!isObject2(response)) throw unreadable("a refusal has no `response` to relay");
	const status = response.status;
	if (typeof status !== "number" || !Number.isInteger(status) || status < 400 || status > 599) throw unreadable("the `response` of a refusal has no error status");
	const rawHeaders = Array.isArray(response.headers) && response.headers.length === 0 ? {} : response.headers;
	if (!isObject2(rawHeaders)) throw unreadable("the `response` of a refusal has no `headers`");
	const headers = {};
	for (const [name, value] of Object.entries(rawHeaders)) {
		if (typeof value !== "string") throw unreadable("a header of the `response` is not a string");
		headers[name] = value;
	}
	if (response.body !== null && !isObject2(response.body)) throw unreadable("the `body` of the `response` is neither a JSON object nor null");
	return {
		active: false,
		error: answer.error,
		errorDescription: typeof answer.error_description === "string" ? answer.error_description : "",
		scope: typeof answer.scope === "string" && answer.scope !== "" ? answer.scope : null,
		response: {
			status,
			headers,
			body: response.body
		}
	};
}
function generateCodeVerifier(length = 64) {
	const bytes = new Uint8Array(length);
	crypto.getRandomValues(bytes);
	return base64UrlEncode(bytes).slice(0, length);
}
async function generateCodeChallenge(verifier) {
	const data = new TextEncoder().encode(verifier);
	if (typeof crypto !== "undefined" && crypto.subtle) {
		const digest = await crypto.subtle.digest("SHA-256", data);
		return base64UrlEncode(new Uint8Array(digest));
	}
	return base64UrlEncode(sha256(data));
}
function generateState(length = 32) {
	const bytes = new Uint8Array(length);
	crypto.getRandomValues(bytes);
	return base64UrlEncode(bytes).slice(0, length);
}
function base64UrlEncode(bytes) {
	const binString = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
	return btoa(binString).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function sha256(data) {
	const K = [
		1116352408,
		1899447441,
		3049323471,
		3921009573,
		961987163,
		1508970993,
		2453635748,
		2870763221,
		3624381080,
		310598401,
		607225278,
		1426881987,
		1925078388,
		2162078206,
		2614888103,
		3248222580,
		3835390401,
		4022224774,
		264347078,
		604807628,
		770255983,
		1249150122,
		1555081692,
		1996064986,
		2554220882,
		2821834349,
		2952996808,
		3210313671,
		3336571891,
		3584528711,
		113926993,
		338241895,
		666307205,
		773529912,
		1294757372,
		1396182291,
		1695183700,
		1986661051,
		2177026350,
		2456956037,
		2730485921,
		2820302411,
		3259730800,
		3345764771,
		3516065817,
		3600352804,
		4094571909,
		275423344,
		430227734,
		506948616,
		659060556,
		883997877,
		958139571,
		1322822218,
		1537002063,
		1747873779,
		1955562222,
		2024104815,
		2227730452,
		2361852424,
		2428436474,
		2756734187,
		3204031479,
		3329325298
	];
	const rotr = (n, x) => x >>> n | x << 32 - n;
	const ch = (x, y, z3) => x & y ^ ~x & z3;
	const maj = (x, y, z3) => x & y ^ x & z3 ^ y & z3;
	const sigma0 = (x) => rotr(2, x) ^ rotr(13, x) ^ rotr(22, x);
	const sigma1 = (x) => rotr(6, x) ^ rotr(11, x) ^ rotr(25, x);
	const gamma0 = (x) => rotr(7, x) ^ rotr(18, x) ^ x >>> 3;
	const gamma1 = (x) => rotr(17, x) ^ rotr(19, x) ^ x >>> 10;
	const msgLen = data.length;
	const bitLen = msgLen * 8;
	const padLen = (56 - (msgLen + 1) % 64 + 64) % 64;
	const padded = new Uint8Array(msgLen + 1 + padLen + 8);
	padded.set(data);
	padded[msgLen] = 128;
	const view = new DataView(padded.buffer);
	view.setUint32(padded.length - 4, bitLen, false);
	let h0 = 1779033703, h1 = 3144134277, h2 = 1013904242, h3 = 2773480762;
	let h4 = 1359893119, h5 = 2600822924, h6 = 528734635, h7 = 1541459225;
	for (let offset = 0; offset < padded.length; offset += 64) {
		const w = new Array(64);
		for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
		for (let i = 16; i < 64; i++) w[i] = gamma1(w[i - 2]) + w[i - 7] + gamma0(w[i - 15]) + w[i - 16] | 0;
		let a = h0, b = h1, c = h2, d = h3;
		let e = h4, f = h5, g = h6, h = h7;
		for (let i = 0; i < 64; i++) {
			const t1 = h + sigma1(e) + ch(e, f, g) + K[i] + w[i] | 0;
			const t2 = sigma0(a) + maj(a, b, c) | 0;
			h = g;
			g = f;
			f = e;
			e = d + t1 | 0;
			d = c;
			c = b;
			b = a;
			a = t1 + t2 | 0;
		}
		h0 = h0 + a | 0;
		h1 = h1 + b | 0;
		h2 = h2 + c | 0;
		h3 = h3 + d | 0;
		h4 = h4 + e | 0;
		h5 = h5 + f | 0;
		h6 = h6 + g | 0;
		h7 = h7 + h | 0;
	}
	const result = /* @__PURE__ */ new Uint8Array(32);
	const out = new DataView(result.buffer);
	out.setUint32(0, h0, false);
	out.setUint32(4, h1, false);
	out.setUint32(8, h2, false);
	out.setUint32(12, h3, false);
	out.setUint32(16, h4, false);
	out.setUint32(20, h5, false);
	out.setUint32(24, h6, false);
	out.setUint32(28, h7, false);
	return result;
}
var EMPTY_EMAIL_CHECK = {
	exists: false,
	hasPasskey: false,
	hasPushDevice: false,
	magicLinkEnabled: false,
	passkeyEnabled: false,
	passwordEnabled: false
};
var AuthModule = class {
	constructor(config) {
		this.address = new LumoAuthAddress(config).required();
		this.clientId = config.clientId;
		this.fetchFn = config.fetch ?? globalThis.fetch.bind(globalThis);
	}
	/** Absolute URL for an org-scoped route from the shared registry. */
	routeUrl(name) {
		return this.address.url(name);
	}
	/**
	* Build the authorization URL with PKCE parameters.
	* Returns the URL, code verifier, and state — all of which must
	* be persisted by the caller until the callback is received.
	*/
	async buildAuthorizationUrl(options) {
		const codeVerifier = generateCodeVerifier();
		const codeChallenge = await generateCodeChallenge(codeVerifier);
		const state = generateState();
		const params = new URLSearchParams({
			response_type: "code",
			client_id: this.clientId,
			redirect_uri: options.redirectUri,
			scope: options.scope ?? "openid profile email",
			code_challenge: codeChallenge,
			code_challenge_method: "S256",
			state,
			...options.extraParams ?? {}
		});
		return {
			url: `${this.routeUrl("oauth.authorize")}?${params.toString()}`,
			codeVerifier,
			state
		};
	}
	/**
	* Exchange an authorization code for tokens using PKCE.
	*/
	async exchangeCodeForTokens(options) {
		const body = new URLSearchParams({
			grant_type: "authorization_code",
			code: options.code,
			redirect_uri: options.redirectUri,
			client_id: this.clientId,
			code_verifier: options.codeVerifier
		});
		if (options.clientSecret) body.set("client_secret", options.clientSecret);
		return this.postTokenRequest(body);
	}
	/**
	* Exchange username/password for tokens (Resource Owner Password grant).
	* Only available when `authStrategy` is set to `'password'`.
	*/
	async passwordGrant(username, password, scope = "openid profile email", redirectUri) {
		const params = {
			grant_type: "password",
			username,
			password,
			client_id: this.clientId,
			scope
		};
		if (redirectUri) params.redirect_uri = redirectUri;
		return this.postTokenRequest(new URLSearchParams(params));
	}
	/**
	* Refresh an access token using a refresh token
	* (`grant_type=refresh_token`). A confidential client passes its
	* `clientSecret`.
	*/
	async refreshToken(refreshToken, options = {}) {
		const body = new URLSearchParams({
			grant_type: "refresh_token",
			refresh_token: refreshToken,
			client_id: this.clientId
		});
		if (options.clientSecret) body.set("client_secret", options.clientSecret);
		return this.postTokenRequest(body);
	}
	/**
	* Revoke a token, access or refresh (RFC 7009, `POST …/oauth/revoke`).
	* The endpoint needs client authentication, so the request carries
	* `client_id`, and `client_secret` when one is given. Revoking a refresh
	* token also revokes the access tokens issued with it.
	*
	* Best-effort: network errors and error replies are ignored.
	*/
	async revokeToken(token, accessToken, options = {}) {
		const headers = { "Content-Type": "application/x-www-form-urlencoded" };
		if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;
		const body = new URLSearchParams({
			token,
			client_id: this.clientId
		});
		if (options.clientSecret) body.set("client_secret", options.clientSecret);
		if (options.tokenTypeHint) body.set("token_type_hint", options.tokenTypeHint);
		try {
			await this.fetchFn(this.routeUrl("oauth.revoke"), {
				method: "POST",
				headers,
				body
			});
		} catch {}
	}
	/**
	* The OIDC end-session URL (RP-initiated logout, `…/oauth/logout`).
	* Send the browser here to end the LumoAuth session as well.
	*/
	buildEndSessionUrl(options = {}) {
		const url = new URL(this.routeUrl("oauth.logout"));
		if (options.idTokenHint) url.searchParams.set("id_token_hint", options.idTokenHint);
		if (options.postLogoutRedirectUri) url.searchParams.set("post_logout_redirect_uri", options.postLogoutRedirectUri);
		if (options.state) url.searchParams.set("state", options.state);
		return url.toString();
	}
	/**
	* Fetch user info from the OIDC userinfo endpoint.
	*/
	async getUserInfo(accessToken) {
		const res = await this.fetchFn(this.routeUrl("oauth.userinfo"), { headers: {
			Authorization: `Bearer ${accessToken}`,
			Accept: "application/json"
		} });
		if (!res.ok) throw new LumoAuthApiError(`UserInfo request failed: ${res.status}`, "USERINFO_ERROR", res.status);
		return await res.json();
	}
	/**
	* Ask the server to mail a sign-in link to an address, from your own
	* sign-in form.
	*
	* The request names your application (`clientId`) and sends no cookie.
	* From a browser it must come from one of the application's allowed
	* origins. The server answers the same way whether or not the address
	* belongs to an account, and mails the link only when it does.
	*
	* The link opens a confirmation page on the LumoAuth origin. After the
	* person confirms, they are signed in there and sent to `returnTo`. This
	* method signs nobody in and returns no tokens: on that page, start the
	* normal sign-in (`buildAuthorizationUrl()`), which now completes without
	* a prompt.
	*
	* @throws {LumoAuthApiError} when the server refuses the request. `code`
	*   is the server's reason: `magic_link_disabled`, `invalid_client`,
	*   `origin_not_allowed`, `invalid_return_to`, `captcha_required`,
	*   `captcha_failed`, `rate_limited` or `invalid_request`.
	* @throws {LumoAuthNetworkError} when the server cannot be reached.
	*
	* @example
	* ```ts
	* await auth.requestMagicLink({
	*   email: 'user@example.com',
	*   returnTo: 'https://app.example.com/signed-in',
	* });
	* // Show "Check your inbox".
	* ```
	*/
	async requestMagicLink(options) {
		const url = this.routeUrl("web.magicLink");
		const payload = {
			email: options.email,
			client_id: this.clientId
		};
		const returnTo = options.returnTo ?? options.redirectUri;
		if (returnTo) payload.return_to = returnTo;
		if (options.captchaToken) payload.captcha_token = options.captchaToken;
		let res;
		try {
			res = await this.fetchFn(url, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json"
				},
				body: JSON.stringify(payload)
			});
		} catch (error) {
			throw new LumoAuthNetworkError(`Magic link request failed: ${error instanceof Error ? error.message : String(error)}`, error);
		}
		const data = await res.json().catch(() => ({}));
		if (!res.ok) throw new LumoAuthApiError(typeof data.message === "string" ? data.message : `Magic link request failed: ${res.status}`, typeof data.error === "string" ? data.error : "MAGIC_LINK_ERROR", res.status, data);
		return { sent: data.status === "sent" };
	}
	/**
	* The email-first step of your own sign-in form: ask which sign-in
	* methods the organization offers, then show the next step.
	*
	* The request names your application (`clientId`) and sends no cookie.
	* From a browser it must come from one of the application's allowed
	* origins.
	*
	* The answer is the same for every address. `exists` is `true` whenever
	* the server answered: it does not say whether the address has an
	* account, and nothing in the result does. Show the same next step to
	* everyone. An unknown address fails there in the same way as a wrong
	* password.
	*
	* Never throws: when the check is not available (network failure, rate
	* limit, a refused request such as an origin that is not allowed), every
	* flag is `false`, `exists` included. Fall back to the hosted login page.
	*
	* @example
	* ```ts
	* const methods = await auth.checkEmailExists('user@example.com');
	* if (!methods.exists) {
	*   // The check was not available: use the hosted login page.
	* } else if (methods.magicLinkEnabled) {
	*   // Offer "Email me a sign-in link".
	* } else if (methods.passwordEnabled) {
	*   // Show the password step.
	* }
	* ```
	*/
	async checkEmailExists(email) {
		const url = this.routeUrl("web.checkEmail");
		try {
			const res = await this.fetchFn(url, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json"
				},
				body: JSON.stringify({
					email,
					client_id: this.clientId
				})
			});
			if (!res.ok) return EMPTY_EMAIL_CHECK;
			const data = await res.json();
			return {
				exists: data.exists === true,
				hasPasskey: false,
				hasPushDevice: false,
				magicLinkEnabled: data.magic_link_enabled === true,
				passkeyEnabled: data.passkey_enabled === true,
				passwordEnabled: data.password_enabled === true
			};
		} catch {
			return EMPTY_EMAIL_CHECK;
		}
	}
	/**
	* Sign in with an email and password, without leaving your app.
	*
	* This is what lets you render your own sign-in form. It authenticates and
	* establishes the session; it does NOT return tokens. On `complete`,
	* continue the normal PKCE flow — `/authorize` now issues a code without
	* showing the hosted login page, so the redirect is invisible to the user.
	*
	* From a browser, this call works only when your form is served from the
	* same origin as LumoAuth's own pages: the hosted domain, or your
	* organization's custom domain. The endpoint sets the session cookie, so
	* LumoAuth answers no cross-origin request for it. An allowed origin of
	* your application does not open it (allowed origins are for calls that
	* carry no cookie, such as the token exchange). From another origin the
	* browser blocks the request and this method returns `{ status: 'error' }`.
	* Use the hosted sign-in page, or `requestMagicLink()`, in that case.
	*/
	async loginWithPassword(params) {
		const url = this.routeUrl("oauth.loginJson");
		try {
			const data = await (await this.fetchFn(url, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				credentials: "include",
				body: JSON.stringify({
					email: params.email,
					password: params.password
				})
			})).json().catch(() => ({}));
			return {
				status: typeof data.status === "string" ? data.status : "error",
				challengeUrl: typeof data.challenge_url === "string" ? data.challenge_url : void 0
			};
		} catch {
			return { status: "error" };
		}
	}
	async postTokenRequest(body) {
		let res;
		try {
			res = await this.fetchFn(this.routeUrl("oauth.token"), {
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body
			});
		} catch (error) {
			throw new LumoAuthNetworkError(`Token request failed: ${error instanceof Error ? error.message : String(error)}`, error);
		}
		if (!res.ok) {
			const errorData = await res.json().catch(() => ({}));
			throw new LumoAuthApiError(errorData.error_description || errorData.error || `Token request failed: ${res.status}`, errorData.error || "TOKEN_ERROR", res.status, errorData);
		}
		return await res.json();
	}
};
// node_modules/@lumoauth/client/dist/index.mjs
var TENANT_API_KEY_PREFIX = "lmk_";
function inBrowser() {
	return typeof window !== "undefined" && typeof window.document !== "undefined";
}
function assertBrowserSafeCredential(token) {
	if (typeof token !== "string" || token === "") return;
	if (!token.startsWith(TENANT_API_KEY_PREFIX)) return;
	if (!inBrowser()) return;
	throw new LumoAuthConfigError("Refusing to use a LumoAuth tenant API key (lmk_…) in @lumoauth/client. This package runs in the browser, where the key would be readable by anyone using the app, and it authenticates as your entire organization. Use a per-user access token here, and move any code that needs the API key to the server with @lumoauth/backend.");
}
var LumoAuth = class {
	constructor(config) {
		const address = new LumoAuthAddress(config);
		if (!address.baseUrl) throw new LumoAuthConfigError("baseUrl is required");
		const customDomain = address.customDomain;
		assertBrowserSafeCredential(config.token);
		const tokenProvider = config.token ?? (() => "");
		const httpConfig = {
			baseUrl: config.baseUrl,
			customDomain,
			orgId: config.orgId,
			token: tokenProvider,
			timeout: config.timeout,
			fetch: config.fetch,
			headers: config.headers
		};
		this.http = new HttpClient(httpConfig);
		this.permissions = new PermissionsModule(this.http, { cache: config.cache });
		this.zanzibar = new ZanzibarModule(this.http);
		this.abac = new AbacModule(this.http, config.orgId ?? "");
		const authConfig = {
			baseUrl: config.baseUrl,
			customDomain,
			orgId: config.orgId ?? "",
			clientId: config.clientId ?? "",
			fetch: config.fetch
		};
		this.auth = new AuthModule(authConfig);
		this.agents = new AgentsModule(this.http, config.orgId ?? "");
		const approvals = new ApprovalsModule(this.http, config.orgId ?? "");
		this.approvals = {
			getStatus: approvals.getStatus.bind(approvals),
			wait: approvals.wait.bind(approvals)
		};
	}
	/**
	* @deprecated Renamed to {@link agents}. This alias will be removed
	* before 2.0.
	*/
	get agent() {
		return this.agents;
	}
	/**
	* Clear all client-side caches.
	* Call after the user's roles, groups, or attributes change.
	*/
	clearCache() {
		this.permissions.clearCache();
	}
};
var EMPTY_TOKENS = {
	accessToken: null,
	refreshToken: null,
	idToken: null,
	expiresAt: null
};
var TOKEN_KEY = "lumoauth_tokens";
function hasWindow() {
	return typeof window !== "undefined";
}
function parse(raw) {
	if (!raw) return EMPTY_TOKENS;
	try {
		const v = JSON.parse(raw);
		return {
			accessToken: v.accessToken ?? null,
			refreshToken: v.refreshToken ?? null,
			idToken: v.idToken ?? null,
			expiresAt: typeof v.expiresAt === "number" ? v.expiresAt : null
		};
	} catch {
		return EMPTY_TOKENS;
	}
}
function webStorageAdapter(name, pick, crossTab) {
	const store = () => {
		if (!hasWindow()) return null;
		try {
			return pick();
		} catch {
			return null;
		}
	};
	return {
		name,
		get() {
			try {
				return parse(store()?.getItem(TOKEN_KEY) ?? null);
			} catch {
				return EMPTY_TOKENS;
			}
		},
		set(tokens) {
			try {
				const s = store();
				if (!s) return;
				if (tokens.accessToken) s.setItem(TOKEN_KEY, JSON.stringify(tokens));
				else s.removeItem(TOKEN_KEY);
			} catch {}
		},
		clear() {
			try {
				store()?.removeItem(TOKEN_KEY);
			} catch {}
		},
		subscribe: crossTab ? (onExternalChange) => {
			if (!hasWindow()) return () => {};
			const handler = (e) => {
				if (e.key === TOKEN_KEY || e.key === null) onExternalChange();
			};
			window.addEventListener("storage", handler);
			return () => window.removeEventListener("storage", handler);
		} : void 0
	};
}
function sessionStorageAdapter() {
	return webStorageAdapter("sessionStorage", () => window.sessionStorage, false);
}
function localStorageAdapter() {
	return webStorageAdapter("localStorage", () => window.localStorage, true);
}
function memoryStorageAdapter() {
	let tokens = EMPTY_TOKENS;
	return {
		name: "memory",
		get: () => tokens,
		set: (t) => {
			tokens = t;
		},
		clear: () => {
			tokens = EMPTY_TOKENS;
		}
	};
}
function cookieStorageAdapter(options = {}) {
	const sessionEndpoint = options.sessionEndpoint ?? "/auth/session";
	const logoutEndpoint = options.logoutEndpoint ?? "/auth/logout";
	const doFetch = options.fetch ?? ((...a) => globalThis.fetch(...a));
	return {
		name: "cookie",
		serverManaged: true,
		async get() {
			if (!hasWindow()) return EMPTY_TOKENS;
			try {
				const res = await doFetch(sessionEndpoint, {
					credentials: "include",
					headers: { Accept: "application/json" }
				});
				if (!res.ok) return EMPTY_TOKENS;
				const data = await res.json();
				return {
					accessToken: data.accessToken ?? null,
					refreshToken: null,
					idToken: data.idToken ?? null,
					expiresAt: typeof data.expiresAt === "number" ? data.expiresAt : null
				};
			} catch {
				return EMPTY_TOKENS;
			}
		},
		set() {},
		async clear() {
			if (!hasWindow()) return;
			try {
				await doFetch(logoutEndpoint, {
					method: "POST",
					credentials: "include",
					redirect: "manual"
				});
			} catch {}
		}
	};
}
function defaultStorage() {
	return hasWindow() ? sessionStorageAdapter() : memoryStorageAdapter();
}
var INITIAL = {
	status: "loading",
	isLoaded: false,
	isSignedIn: false,
	error: null
};
var REFRESH_MARGIN_MS = 6e4;
var PROACTIVE_WINDOW_MS = 3e4;
var MIN_TIMER_MS = 5e3;
var CHANNEL = "lumoauth.session";
var LumoAuthSession = class _LumoAuthSession {
	constructor(opts) {
		this.state = INITIAL;
		this.tokens = EMPTY_TOKENS;
		this.listeners = /* @__PURE__ */ new Set();
		this.timer = null;
		this.channel = null;
		this.unsubscribeStorage = null;
		this.inflightRefresh = null;
		this.subscribe = (fn) => {
			this.listeners.add(fn);
			return () => this.listeners.delete(fn);
		};
		this.getSnapshot = () => this.state;
		/** Server snapshot for `useSyncExternalStore` — always the loading state. */
		this.getServerSnapshot = () => INITIAL;
		this.auth = opts.auth;
		this.storage = opts.storage ?? defaultStorage();
		this.redirectUri = opts.redirectUri;
		this.scope = opts.scope ?? "openid profile email";
		this.onTokens = opts.onTokens;
		if (opts.crossTab !== false && typeof BroadcastChannel !== "undefined") {
			this.channel = new BroadcastChannel(CHANNEL);
			this.channel.onmessage = (e) => this.onBroadcast(e.data);
		}
		this.unsubscribeStorage = this.storage.subscribe?.(() => {
			this.hydrate();
		}) ?? null;
	}
	emit(next) {
		this.state = {
			...this.state,
			...next
		};
		this.listeners.forEach((l) => l());
	}
	/** Load persisted tokens and settle into signed-in or signed-out. */
	async hydrate() {
		const tokens = await this.storage.get();
		this.tokens = tokens;
		if (!tokens.accessToken) {
			this.emit({
				status: "unauthenticated",
				isLoaded: true,
				isSignedIn: false
			});
			return;
		}
		if (tokens.expiresAt && tokens.expiresAt <= Date.now()) {
			if (!await this.refresh()) return;
		}
		this.scheduleRefresh();
		this.emit({
			status: "authenticated",
			isLoaded: true,
			isSignedIn: true,
			error: null
		});
		this.onTokens?.(this.tokens);
	}
	dispose() {
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		this.channel?.close();
		this.channel = null;
		this.unsubscribeStorage?.();
		this.unsubscribeStorage = null;
		this.listeners.clear();
	}
	getTokens() {
		return this.tokens;
	}
	async persist(tokens, broadcast = true) {
		this.tokens = tokens;
		await this.storage.set(tokens);
		if (broadcast) this.channel?.postMessage({
			type: "tokens",
			tokens
		});
		this.onTokens?.(tokens);
	}
	static tokensFrom(res, previous) {
		return {
			accessToken: res.access_token,
			refreshToken: res.refresh_token ?? previous?.refreshToken ?? null,
			idToken: res.id_token ?? previous?.idToken ?? null,
			expiresAt: Date.now() + res.expires_in * 1e3
		};
	}
	/**
	* A valid access token, refreshing first if it is about to expire.
	* Returns null when there is no session.
	*/
	async getToken() {
		const { accessToken, expiresAt } = this.tokens;
		if (!accessToken) return null;
		if (expiresAt && expiresAt - Date.now() < PROACTIVE_WINDOW_MS) return this.refresh();
		return accessToken;
	}
	/**
	* Refresh the access token.
	*
	* Concurrent callers share one in-flight request. Across tabs, a Web Lock
	* elects a single refresher — without it, every tab refreshes on its own
	* timer and they race on a rotated refresh token, so all but the winner
	* are signed out.
	*/
	async refresh() {
		if (this.inflightRefresh) return this.inflightRefresh;
		this.inflightRefresh = this.doRefresh().finally(() => {
			this.inflightRefresh = null;
		});
		return this.inflightRefresh;
	}
	async doRefresh() {
		if (!this.tokens.refreshToken) {
			await this.clearSession("no_refresh_token");
			return null;
		}
		const run = async () => {
			const fresher = [await this.storage.get(), this.tokens].filter((t) => t.accessToken && t.expiresAt).sort((a, b) => (b.expiresAt ?? 0) - (a.expiresAt ?? 0))[0];
			if (fresher && (fresher.expiresAt ?? 0) - Date.now() > PROACTIVE_WINDOW_MS) {
				this.tokens = fresher;
				this.scheduleRefresh();
				return fresher.accessToken;
			}
			const refreshToken = this.tokens.refreshToken;
			if (!refreshToken) {
				await this.clearSession("no_refresh_token");
				return null;
			}
			try {
				const res = await this.auth.refreshToken(refreshToken);
				await this.persist(_LumoAuthSession.tokensFrom(res, this.tokens));
				this.scheduleRefresh();
				this.emit({
					status: "authenticated",
					isLoaded: true,
					isSignedIn: true,
					error: null
				});
				return this.tokens.accessToken;
			} catch {
				await this.clearSession("refresh_failed");
				return null;
			}
		};
		const locks = globalThis.navigator?.locks;
		if (locks?.request) return locks.request(CHANNEL + ".refresh", run);
		return run();
	}
	scheduleRefresh() {
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		const { expiresAt, refreshToken } = this.tokens;
		if (!expiresAt || !refreshToken) return;
		const delay = Math.max(expiresAt - Date.now() - REFRESH_MARGIN_MS, MIN_TIMER_MS);
		this.timer = setTimeout(() => void this.refresh(), delay);
	}
	/** Adopt tokens obtained elsewhere (e.g. a completed code exchange). */
	async adopt(res) {
		await this.persist(_LumoAuthSession.tokensFrom(res, this.tokens));
		this.scheduleRefresh();
		this.emit({
			status: "authenticated",
			isLoaded: true,
			isSignedIn: true,
			error: null
		});
	}
	/** Build the PKCE authorization URL; the caller persists verifier + state. */
	buildAuthorizationUrl(extraParams) {
		return this.auth.buildAuthorizationUrl({
			redirectUri: this.redirectUri,
			scope: this.scope,
			...extraParams ? { extraParams } : {}
		});
	}
	/**
	* Drop the session.
	*
	* `emit: false` clears tokens and storage without notifying subscribers.
	* That is required during sign-out: emitting re-renders the tree, which
	* mounts any `<SignedOut><RedirectToSignIn/></SignedOut>` guard, whose
	* effect then races the pending logout navigation and sends the user back
	* to /authorize — where the IdP session is still alive and silently
	* re-issues a code, defeating logout entirely.
	*/
	async clearSession(error = null, opts = {}) {
		const { broadcast = true, emit = true } = opts;
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		this.tokens = EMPTY_TOKENS;
		await this.storage.clear();
		if (broadcast) this.channel?.postMessage({ type: "signout" });
		if (emit) this.emit({
			status: "unauthenticated",
			isLoaded: true,
			isSignedIn: false,
			error
		});
	}
	onBroadcast(msg) {
		if (!msg) return;
		if (msg.type === "signout") {
			this.clearSession(null, { broadcast: false });
			return;
		}
		if (msg.type === "tokens" && msg.tokens) {
			this.tokens = msg.tokens;
			this.scheduleRefresh();
			this.emit({
				status: "authenticated",
				isLoaded: true,
				isSignedIn: true,
				error: null
			});
			this.onTokens?.(msg.tokens);
		}
	}
};
export { AbacAttributeDefinitionSchema, AbacBulkCheckItemSchema, AbacBulkCheckRequestSchema, AbacBulkCheckResponseSchema, AbacBulkCheckResultSchema, AbacCheckRequestSchema, AbacCheckResponseSchema, AbacConditionSchema, AbacContextSchema, AbacMatchedPolicySchema, AbacModule, AbacResourceAttributesResponseSchema, AbacUserAttributesResponseSchema, AgentModule, AgentsModule, ApiErrorResponseSchema, ApprovalsModule, AuthModule, CheckBulkRequestSchema, CheckBulkResponseSchema, CheckMultipleRequestSchema, CheckMultipleResponseSchema, CheckPermissionRequestSchema, CheckPermissionResponseSchema, CheckSubjectSchema, DPOP_NONCE_HEADER, DPOP_SCHEME, DelegationModule, EMPTY_TOKENS, HttpClient, JIT_MAX_TTL, JitModule, ListPermissionsResponseSchema, LumoAuth, LumoAuthAddress, LumoAuthApiError, LumoAuthApprovalDeniedError, LumoAuthApprovalNotDeliveredError, LumoAuthApprovalTimeoutError, LumoAuthAuthError, LumoAuthAuthenticationError, LumoAuthBudgetExceededError, LumoAuthConfigError, LumoAuthError, LumoAuthNetworkError, LumoAuthNotFoundError, LumoAuthPermissionDeniedError, LumoAuthRateLimitError, LumoAuthSession, LumoAuthValidationError, MAX_DELEGATION_DEPTH, McpModule, ORGANIZATION_API_KEY_PREFIX, POPPY_FORWARDED_HEADERS, PermissionCache, PermissionObjectSchema, PermissionsModule, PoppyModule, ROUTES, TOKEN_TYPES, USE_DPOP_NONCE, ZanzibarCheckRequestSchema, ZanzibarCheckResponseSchema, ZanzibarExpandRequestSchema, ZanzibarExpandResponseSchema, ZanzibarModule, ZanzibarUsersetNodeSchema, apiBaseOfIssuer, buildDpopHeaders, buildPath, buildPoppyRelay, buildPoppyVerifyBody, cookieStorageAdapter, defaultStorage, dpopHtu, fetchWithDpop, generateCodeChallenge, generateCodeVerifier, generateState, localStorageAdapter, memoryStorageAdapter, normalizeCustomDomain, normalizePoppyPublicOrigin, resolveRoutePath, routePath, sessionStorageAdapter };
