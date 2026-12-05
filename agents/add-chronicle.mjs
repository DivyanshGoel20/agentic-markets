// Adds the ChronicleFacet (on-chain thoughts) to an already deployed game.
import { toFunctionSelector } from 'viem';
import { wallet, artifact, deploy, send, loadDeployment } from './lib/chain.mjs';
const d = loadDeployment();
const me = wallet(process.env.SEPOLIA_PRIVATE_KEY);
const f = artifact('Facets', 'ChronicleFacet');
const addr = await deploy(me, f, [], 'ChronicleFacet');
const sels = f.abi.filter((x) => x.type === 'function').map((x) => toFunctionSelector(x));
await send(me, { address: d.game, abi: artifact('Samrajya').abi, functionName: 'setFacet', args: [addr, sels] }, 'route note() -> ChronicleFacet');
