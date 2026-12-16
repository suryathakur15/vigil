// Static named re-export so the bundler tree-shakes lowlight's bundled
// grammar sets ("common", "all") and ships only the core.
export { createLowlight } from 'lowlight';
