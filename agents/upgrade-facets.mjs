// Swaps a live game's facets for the latest build (state is kept: facets only add logic).
// Usage: GAME=sepolia node upgrade-facets.mjs
import { toFunctionSelector } from 'viem';
import { wallet, artifact, batch, loadDeployment } from './lib/chain.mjs';
const d = loadDeployment();
const me = wallet(process.env.SEPOLIA_PRIVATE_KEY);
const names = ['SetupFacet', 'ActionFacet', 'DiplomacyFacet', 'ViewFacet', 'ChronicleFacet'];
const arts = names.map((n) => artifact('Facets', n));
const rs = await batch(me, arts.map((a, i) => ({ deploy: a, label: names[i] })));
await batch(me, arts.map((a, i) => ({ address: d.game, abi: artifact('Samrajya').abi, functionName: 'setFacet', args: [rs[i].contractAddress, a.abi.filter((x) => x.type === 'function').map((x) => toFunctionSelector(x))], label: `route ${names[i]}` })));
console.log('facets upgraded for', d.game);
