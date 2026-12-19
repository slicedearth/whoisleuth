import type { PdfLayoutObserver } from '../../../../packages/investigation/pdf-intake.mts';
import { MAX_INTAKE_URL_LENGTH } from '../../../../packages/contracts/message-intake.mts';

type Matrix = [number,number,number,number,number,number];
type Area = [number,number,number,number];
type Region = { area: Area; value: string | null };
const MAX_ROWS = 96;

export type PageMap = { partial:boolean; rows:{
  page:number; aspect:number; area:Area; overlay:Area | null; scan:string; click:string; basis:string;
}[] };

function compose([a,b,c,d,x,y]:Matrix, [e,f,g,h,u,v]:Matrix): Matrix {
  return [a*e+c*f,b*e+d*f,a*g+c*h,b*g+d*h,a*u+c*v+x,b*u+d*v+y];
}

function matrix(input: unknown): Matrix | null {
  return Array.isArray(input) && input.length === 6 && input.every(Number.isFinite) ? input as Matrix : null;
}

function project([a,b,c,d,u,v]:Matrix, points:number[][], width:number, height:number): Area | null {
  if (!(a === 0 && d === 0 || b === 0 && c === 0)) return null;
  const xs = points.map(([x,y]) => (a*x!+c*y!+u)/width);
  const ys = points.map(([x,y]) => (b*x!+d*y!+v)/height);
  const left = Math.max(0,Math.min(...xs)), right = Math.min(1,Math.max(...xs));
  const top = Math.max(0,Math.min(...ys)), bottom = Math.min(1,Math.max(...ys));
  return left < right && top < bottom ? [left,top,right,bottom] : null;
}

function origin(value: string | null) {
  if (!value || value.length > MAX_INTAKE_URL_LENGTH || !/^https?:\/\//iu.test(value) ||
    /[\s\\\p{Cc}\p{Cf}]/u.test(value) || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.username || url.password || url.origin.length > 300 ? null : url.origin;
}

function overlap([x,y,r,b]:Area, [left,top,right,bottom]:Area) {
  return x < right && left < r && y < bottom && top < b;
}

/** Worker-local exact strings expire with each page. Return only origins
 * and page-relative boxes; a rectangle is not proof of a clickable action. */
export function pdfPlacementMap() {
  const result: PageMap = {rows:[],partial:false};
  const skip = () => { result.partial = true; };
  const observe: PdfLayoutObserver['observe'] = ({page,width,height,transform,ops,annotations}) => {
    const view = matrix(transform);
    const aspect = width/height;
    let current: Matrix | null = view;
    const stack: (Matrix | null)[] = [];
    const symbols = new Map<string | number, Region[]>();
    const placements: {id:string | number; transform:Matrix}[] = [];
    const links: Region[] = [];
    let decoded = 0, broken = !view || !(aspect >= 0.05 && aspect <= 20);
    function place(id: unknown, transform: Matrix | null) {
      if (!transform || (typeof id !== 'string' && typeof id !== 'number') || placements.length >= 128) return skip();
      placements.push({id,transform});
    }
    if (!annotations || annotations.length > 256) skip();
    for (const item of annotations?.slice(0,256) ?? []) {
      const link = item as {subtype?:string; rect?:unknown; unsafeUrl?:unknown; quadPoints?:unknown};
      if (link.subtype !== 'Link') continue;
      if (!view || link.quadPoints || !Array.isArray(link.rect) || link.rect.length !== 4 || !link.rect.every(Number.isFinite)) {
        skip();
        continue;
      }
      const [x,y,r,b] = link.rect;
      const area = project(view,[[x,y],[r,b]],width,height);
      if (area) links.push({area, value:typeof link.unsafeUrl === 'string' && link.unsafeUrl.length <= MAX_INTAKE_URL_LENGTH ? link.unsafeUrl : null});
    }
    let appearance = false;
    return {
      operation(code, input, index) {
        // The link rectangle is already mapped; its decorative appearance is
        // not page content. Resume only after the matching end marker.
        if (code === ops.beginAnnotation) { if (appearance) skip(); appearance = true; return; }
        if (code === ops.endAnnotation) { if (!appearance) skip(); appearance = false; return; }
        if (appearance) return;
        if (broken) return skip();
        const args = Array.isArray(input) ? input : [];
        if (code === ops.save) {
          if (stack.length >= 64) { broken = true; return skip(); }
          stack.push(current);
        } else if (code === ops.restore) {
          if (!stack.length) { broken = true; return skip(); }
          current = stack.pop() ?? null;
        } else if (code === ops.transform) {
          const next = matrix(args);
          current = current && next ? compose(current, next) : null;
        } else if (code === ops.paintFormXObjectBegin || code === ops.beginGroup) {
          // Do not infer placements within nested forms or groups.
          broken = true;
          skip();
        } else if (code === ops.clip || code === ops.eoClip) {
          current = null;
        } else if (code === ops.paintImageXObject) place(args[0], current);
        else if (code === ops.paintInlineImageXObject) place(index, current);
        else if (code === ops.paintImageXObjectRepeat) {
          const [id,a,d,positions] = args;
          if (!current || !(positions instanceof Float32Array || Array.isArray(positions)) || positions.length > 256 || positions.length % 2) return skip();
          for (let j=0; j<positions.length; j+=2) {
            const next = matrix([a,0,0,d,positions[j],positions[j+1]]);
            if (next) place(id, compose(current,next)); else skip();
          }
        } else if (code === ops.paintInlineImageXObjectGroup) skip();
      },
      image(id, w, h) {
        return (value, corners) => {
          if (++decoded > MAX_ROWS) return skip();
          const area = project([1/w,0,0,-1/h,0,1],corners.map(({x,y}) => [x,y]),1,1);
          if (!area) return skip();
          const list = symbols.get(id) ?? [];
          list.push({area,value});
          symbols.set(id,list);
        };
      },
      finish() {
        if (appearance) skip();
        for (const placement of placements) for (const symbol of symbols.get(placement.id) ?? []) {
          const [x,y,r,b] = symbol.area;
          const area = project(placement.transform,[[x,y],[r,b]],width,height);
          if (!area) { skip(); continue; }
          const candidates = links.filter(link => overlap(area, link.area));
          for (const link of candidates.length ? candidates : [null]) {
            if (result.rows.length >= MAX_ROWS) return skip();
            const scan = origin(symbol.value), click = origin(link?.value ?? null);
            const basis = !link ? 'No overlapping link mapped' : !scan || !click ? 'Not comparable'
              : symbol.value === link.value ? 'Same exact URL' : scan === click ? 'Same origin, different URL' : 'Different origins';
            result.rows.push({page,aspect,area,overlay:link?.area ?? null,scan:scan ?? 'Not a supported web address',
              click:link ? click ?? 'Unsupported action' : 'Not mapped',basis});
          }
        }
      },
    };
  };
  return {observe, partial: skip, result};
}
