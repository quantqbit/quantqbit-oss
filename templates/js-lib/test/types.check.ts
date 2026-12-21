// Not run. `npm run typecheck` compiles this file to prove the type file describes a usable API.
import { hello } from '../src/index';

const greeting: string = hello('types');
void greeting;
