import {execute,type Job} from './engine.ts';
// Dedicated worker has no SDK, network, filesystem or other plugins' state.
const scope=globalThis as unknown as {onmessage:(e:MessageEvent<Job>)=>void;postMessage:(v:unknown)=>void};
scope.onmessage=e=>{void execute(e.data,(done,total)=>scope.postMessage({progress:{done,total}})).then(result=>scope.postMessage({result}),error=>scope.postMessage({error:String(error?.message??error)}));};
