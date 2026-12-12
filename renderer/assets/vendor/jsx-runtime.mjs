const R = window.React;
export const Fragment = R.Fragment;
export const jsx = (type, props, key) => { const { children, ...rest } = props || {}; if (key !== undefined) rest.key = key; return children === undefined ? R.createElement(type, rest) : Array.isArray(children) ? R.createElement(type, rest, ...children) : R.createElement(type, rest, children); };
export const jsxs = jsx;
export const jsxDEV = jsx;
