const ignored=new Set(['.git','.data','.next','.turbo','coverage','node_modules']);
const sensitive=[/^\.env(?!\.(?:example|sample)$)(?:\.|$)/i,/^\.(?:ssh|aws|codex)$/i,/^\.(?:npmrc|pypirc|netrc|git-credentials)$/i,/^credentials?(?:\.|$)/i,/^auth\.json$/i,/^id_(?:rsa|dsa|ecdsa|ed25519)/i,/\.(?:pem|key)$/i];
export const isSensitiveFilePath=(value:string)=>value.split(/[\\/]/).some(part=>sensitive.some(pattern=>pattern.test(part)));
export const isProjectDiscoveryExcluded=(value:string)=>value.split(/[\\/]/).some(part=>part==='dist'||part==='build')||isProjectPathForbidden(value);
export const isProjectPathForbidden=(value:string)=>value.split(/[\\/]/).some(part=>ignored.has(part)||sensitive.some(pattern=>pattern.test(part)));
