// Where each launch pad is: the module the site's build makes from the
// data folder's list of sites (launch-pads.ts, beside vite.config.ts).
declare module "virtual:launch-pads" {
  const pads: readonly {
    readonly name: string;
    readonly latitudeDeg: number;
    readonly longitudeDeg: number;
  }[];
  export default pads;
}
