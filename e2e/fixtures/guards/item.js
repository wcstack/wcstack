import { known } from "./known.js";

export default (_to, _from, { typedParams }) => known.includes(typedParams.id);
