// In the browser the page is always the newest: nothing to update.
export const onUpdate = () => () => {};
export const updateReady = () => false;
export const appInfo = () => ({ on: false, version: '', runtime: '', update: '', at: null });
export const appHeader = () => 'web||';
export const checkUpdate = async () => false;
export const applyUpdate = () => {};
export const startUpdates = () => () => {};
