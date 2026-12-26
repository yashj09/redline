/** True in the hosted build, where the Agent runs in the page and `lib/transport` is swapped for `hosted/transport`. */
export const HOSTED = import.meta.env.MODE === "hosted";
