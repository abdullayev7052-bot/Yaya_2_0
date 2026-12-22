const no = () => { throw new Error('Namunada ishlamaydi'); };
export const constants = {}; export const brotliCompressSync = no; export const createBrotliCompress = no; export const createGzip = no; export const gzipSync = no; export const gunzipSync = no;
export const existsSync = () => false; export const mkdirSync = () => {}; export const readFileSync = no; export const statSync = no;
export const dirname = (p) => p; export const join = (...a) => a.join('/'); export const normalize = (p) => p; export const fileURLToPath = (u) => String(u);
export default {};
