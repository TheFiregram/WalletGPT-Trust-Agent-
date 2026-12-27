// Site actions registered for the browser runtime. Read-only.
import {runTrustNetwork} from './runtime/runtime.js';
export const actions=[{
  name:'check_address',effect:'read',
  purpose:'Check a Solana wallet or token with Scout, Risk and Verdict agents. Returns evidence, flags, conflicts.',
  input_schema:{type:'object',properties:{address:{type:'string',description:'Solana address'}},required:['address']},
  handler:async({address})=>runTrustNetwork(address)
}];
export default actions;
