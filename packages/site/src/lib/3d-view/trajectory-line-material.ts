// How a trajectory's line looks. One CesiumJS material draws every line,
// and says three things without leaning on color alone:
//
// - flown or ahead: the flown part is wide and in the identity's accent;
//   the part ahead is narrow and pale. The place where one becomes the
//   other is a number the material is given, so moving it along the line
//   as the mission clock runs changes no geometry;
// - Predicted or Tracked: a Predicted line is dashed, a Tracked one whole;
// - approximate: the line is parted down its middle into two rails, like
//   the two strokes of "≈".
//
// Which part of a line is drawn at all is two more numbers, so the part
// drawn around the moment on show moves along the line in the same way.
// In a preview there is a second part, given in the same way: the flown
// part behind the vehicle's place at the live moment. The join between
// flown and ahead is then at that place, so nothing after it is drawn as
// flown, on either side of the moment on show.
//
// Towards each end of the part drawn the line fades to nothing, by two
// more numbers for each fade: an end that fades out says that the
// trajectory goes on, where one cut off says that it ends there, which
// only a trajectory's own start and end now do (mission-drawing.ts,
// TURNS_BEHIND). The strength is the pixel's opacity.
//
// Every line has a dark casing, at its edges, at the ends of each dash and
// where a line is cut off, so it stays legible over ice and cloud as well
// as ocean and space.
//
// A line too low to be told from the ground is drawn only where Earth is
// behind it; LOW_HEIGHT_PX says why.
import { Material } from "cesium";
import type { Color } from "cesium";
import type { DrawnLine } from "#lib/3d-view/mission-drawing.js";

/**
 * The width a line is drawn, in CSS pixels: room for the widest line, a
 * flown approximate one, with its casing. The material measures across the
 * line in the same pixels, from this width.
 */
const LINE_WIDTH_PX = 9;
/**
 * CesiumJS draws a polyline half a pixel wider than its geometry's width
 * (PolylineMaterialAppearanceVS in 1.147 adds 0.5), so the geometry is
 * given that much less, and the line is drawn LINE_WIDTH_PX wide.
 */
export const LINE_GEOMETRY_WIDTH_PX = LINE_WIDTH_PX - 0.5;
/**
 * The longest a dash and its gap can be, in meters: 2 to the 22nd, some
 * 4200 km, which is what they come to with Earth a few dozen pixels wide.
 * Every length they can have divides it, so a place along a trajectory can
 * be counted less a whole number of these.
 */
const LONGEST_DASH_PERIOD_M = 2 ** 22;
/**
 * The step in which the material counts the place of each span of a line
 * between two vertices, in meters; see `placeAlongLine`.
 */
const SPAN_BASE_STEP_M = 2 ** 12;
/**
 * The name of the attribute that gives each corner of a line the place of
 * its span, in SPAN_BASE_STEP_M, and of the varying that hands it on.
 */
export const SPAN_STEPS_ATTRIBUTE = "spanSteps";
const SPAN_STEPS_VARYING = "v_spanSteps";

/**
 * How high a line must be, in CSS pixels on screen, to be told from the
 * ground beneath it. One lower than that is drawn only where Earth is
 * behind it, as if it lay on the ground, and never against the sky. With
 * all of Earth in view an orbit 260 km up is a dozen pixels above the
 * ground: where it goes round Earth's edge it would show beside the edge,
 * going out and coming back, as stray marks hanging there; so it stops at
 * the edge. Nearer, where its height can be seen, a line is drawn wherever
 * Earth itself does not hide it. Markers keep to that last rule at every
 * distance: a vehicle seen past Earth's edge has its marker.
 */
const LOW_HEIGHT_PX = 24;

const TYPE = "OpenLaunchTrackerTrajectoryLine";

// Widths, and the lengths of dashes, are in CSS pixels. Where a pixel is
// along the line, in meters, is handed over in two parts (`placeAlongLine`
// says how): the place of the span between two vertices that the pixel is
// in, a whole number of SPAN_BASE_STEP meters counted from the line's
// start, in `v_spanSteps`, and the meters from there, `st.s`.
// `st.t` runs from 0 to 1 across the line.
//
// The dashes belong to the line, not to the screen: each begins a fixed
// number of meters along the trajectory, so a dash stays over the same
// ground as the globe is turned and as the mission clock runs. A dash and
// its gap are 2ⁿ meters long. One n serves the whole view, chosen so that
// they are about DASH_PERIOD long on the ground straight below the camera;
// it changes only as the camera moves nearer or further, when every dash
// becomes two or every two become one. A line seen aslant, as near Earth's
// edge, has shorter dashes on screen, as anything drawn along it would.
// Only where they would be shorter than SHORTEST_DASH_PERIOD, or longer
// than LONGEST_DASH_PERIOD, is n raised or lowered for that stretch.
const SOURCE = /* glsl */ `
in float ${SPAN_STEPS_VARYING};
uniform vec4 flownColor;
uniform vec4 aheadColor;
uniform vec4 casingColor;
uniform float flownShare;
uniform float drawnFromShare;
uniform float drawnToShare;
uniform float liveFromShare;
uniform float liveToShare;
// How strongly the line is drawn towards each end of the part drawn: at
// share s of its length, slope * s + offset, kept between 0 and 1.
uniform float fadeBehindSlope;
uniform float fadeBehindOffset;
uniform float fadeAheadSlope;
uniform float fadeAheadOffset;
uniform float liveFadeBehindSlope;
uniform float liveFadeBehindOffset;
// Where the line starts along its trajectory, in meters, as a whole number
// of SPAN_BASE_STEP less a whole number of LONGEST_DASH_PERIOD, and the
// meters from there.
uniform float lineBaseM;
uniform float lineStartM;
uniform float lengthM;
uniform float dashed;
uniform float parted;
uniform float lineWidth;
// 1 to leave out a line too low to be told from the ground where it is
// against the sky; 0 for a line drawn about a frame center.
uniform float skyRule;

const float FLOWN_HALF_WIDTH = 2.0;
const float AHEAD_HALF_WIDTH = 1.0;
const float PARTING_HALF_WIDTH = 1.0;
const float CASING_WIDTH = 1.5;
const float DASH_PERIOD = 20.0;
const float SHORTEST_DASH_PERIOD = 10.0;
const float LONGEST_DASH_PERIOD = 40.0;
// The share of a dash and its gap that is the dash.
const float DASH_SHARE = 0.6;
const float LONGEST_DASH_PERIOD_LOG2 = 22.0;
const float MOST_STRETCH = 1.6;
// Under this strength nothing of a line can be seen.
const float FAINTEST = 0.004;
const float LOW_HEIGHT = ${LOW_HEIGHT_PX.toFixed(1)};
const float SPAN_BASE_STEP = ${SPAN_BASE_STEP_M.toFixed(1)};

czm_material czm_getMaterial(czm_materialInput materialInput)
{
    czm_material material = czm_getDefaultMaterial(materialInput);

    // Where the pixel is along the line. The span's place is the same at
    // its four corners, and a whole number, so it is rounded to one.
    float spanBaseM = floor(${SPAN_STEPS_VARYING} + 0.5) * SPAN_BASE_STEP;
    float nearM = materialInput.st.s;
    float share = (spanBaseM - lineStartM + nearM) / lengthM;
    // How many meters of the line one CSS pixel covers here, from the
    // meters within the span, which are good to a few millimeters: a share
    // of a line thousands of kilometers long, a step of which is most of a
    // meter, would read zero with the camera close. Taken before anything
    // is discarded, as derivatives must be.
    float perPixelM = max(
        length(vec2(dFdx(nearM), dFdy(nearM))) * czm_pixelRatio,
        0.001
    );

    // The part drawn around the moment on show, and, in a preview, the
    // flown part behind the live moment; elsewhere the second is empty.
    bool aroundShown = share >= drawnFromShare && share <= drawnToShare;
    bool behindLive = share >= liveFromShare && share <= liveToShare;
    // How strongly it is drawn here: the part around the moment on show
    // fades out towards both its ends, the part behind the live moment
    // towards its far end, and where they run into each other the stronger
    // shows.
    float strength = 0.0;
    if (aroundShown) {
        strength = min(
            clamp(fadeBehindSlope * share + fadeBehindOffset, 0.0, 1.0),
            clamp(fadeAheadSlope * share + fadeAheadOffset, 0.0, 1.0)
        );
    }
    if (behindLive) {
        strength = max(
            strength,
            clamp(liveFadeBehindSlope * share + liveFadeBehindOffset, 0.0, 1.0)
        );
    }
    if (strength < FAINTEST) {
        discard;
    }
    // The ends of what is drawn here: of both parts where they run into
    // each other.
    float partFromShare = aroundShown
        ? (behindLive ? min(drawnFromShare, liveFromShare) : drawnFromShare)
        : liveFromShare;
    float partToShare = aroundShown
        ? (behindLive ? max(drawnToShare, liveToShare) : drawnToShare)
        : liveToShare;

    // Where the pixel is from the camera, in meters. CesiumJS hands a
    // polyline's pixels their distance from the camera in gl_FragCoord.w.
    float distanceM = 1.0 / gl_FragCoord.w;
    vec2 onScreen = 2.0 * (gl_FragCoord.xy - czm_viewport.xy) / czm_viewport.zw - 1.0;
    vec3 fromCamera = vec3(
        (onScreen.x + czm_projection[2][0]) * distanceM / czm_projection[0][0],
        (onScreen.y + czm_projection[2][1]) * distanceM / czm_projection[1][1],
        -distanceM
    );
    // How many meters a CSS pixel spans, for each meter from the camera.
    float pixelSpread = 2.0 * czm_pixelRatio / (czm_projection[1][1] * czm_viewport.w);
    // Where a line turns sharply on screen, as one that doubles back does
    // seen from above, CesiumJS draws the corner out to a point up to four
    // times the line's width long. A pixel there covers far fewer meters of
    // the line than a pixel so far from the camera spans, and is left out.
    // A pixel of a line as it should be covers as many, or more where the
    // line is seen aslant; towards the corners of the view it can cover
    // three quarters as many, which MOST_STRETCH leaves room for.
    if (perPixelM * MOST_STRETCH < pixelSpread * distanceM) {
        discard;
    }
    // Low, and seen against the sky: the line of sight through the pixel
    // passes Earth by. Earth is taken as a ball of its widest radius, so
    // nothing is hidden that the true Earth is behind.
    vec3 earthCenter = czm_view[3].xyz;
    float heightM = length(fromCamera - earthCenter) - czm_ellipsoidRadii.x;
    vec3 sightLine = normalize(fromCamera);
    float toNearestM = dot(earthCenter, sightLine);
    bool againstSky = toNearestM <= 0.0
        || length(earthCenter - toNearestM * sightLine) > czm_ellipsoidRadii.x;
    if (skyRule > 0.5 && againstSky && heightM < LOW_HEIGHT * pixelSpread * distanceM) {
        discard;
    }

    bool flown = share < flownShare;
    float fromCenter = abs(materialInput.st.t - 0.5) * lineWidth;
    // A parted line is wider by its parting, so its rails are as wide as a
    // whole line's core.
    float coreHalfWidth = (flown ? FLOWN_HALF_WIDTH : AHEAD_HALF_WIDTH)
        + parted * PARTING_HALF_WIDTH;
    if (fromCenter > coreHalfWidth + CASING_WIDTH) {
        discard;
    }
    bool casing = fromCenter > coreHalfWidth
        || fromCenter < parted * PARTING_HALF_WIDTH;
    // Where the part drawn stops short of the line's own ends, its end is
    // cased as a dash's is.
    float casingM = CASING_WIDTH * perPixelM;
    casing = casing
        || (partFromShare > 0.0 && (share - partFromShare) * lengthM < casingM)
        || (partToShare < 1.0 && (partToShare - share) * lengthM < casingM);

    if (dashed > 0.5) {
        float belowCameraPixelM = max(czm_eyeHeight, 1.0) * pixelSpread;
        float periodLog2 = clamp(
            floor(log2(belowCameraPixelM * DASH_PERIOD) + 0.5),
            ceil(log2(perPixelM * SHORTEST_DASH_PERIOD)),
            floor(log2(perPixelM * LONGEST_DASH_PERIOD))
        );
        float periodM = exp2(clamp(periodLog2, 0.0, LONGEST_DASH_PERIOD_LOG2));
        // Whole numbers of SPAN_BASE_STEP and powers of two are exact in
        // 32 bits, so only the meters within the span are rounded.
        float along = mod(
            mod(lineBaseM + spanBaseM, periodM) + nearM,
            periodM
        ) / perPixelM;
        float dashLength = DASH_SHARE * periodM / perPixelM;
        if (along > dashLength) {
            discard;
        }
        casing = casing || along < CASING_WIDTH || along > dashLength - CASING_WIDTH;
    }

    vec4 color = casing ? casingColor : (flown ? flownColor : aheadColor);
    color = czm_gammaCorrect(color);
    material.diffuse = vec3(0.0);
    material.emission = color.rgb;
    material.alpha = strength;
    return material;
}
`;

export interface LineColors {
  flown: Color;
  ahead: Color;
  casing: Color;
}

/** The uniforms of the material that change after it is made. */
export interface TrajectoryLineUniforms {
  /** The share of the line's length that is flown, from 0 to 1. */
  flownShare: number;
  /**
   * The part of the line that is drawn, as shares of its length: from the
   * one to the other.
   */
  drawnFromShare: number;
  drawnToShare: number;
  /**
   * In a preview, the flown part behind the live moment that is drawn as
   * well, in the same way; `NO_PART` when there is none.
   */
  liveFromShare: number;
  liveToShare: number;
  /**
   * How strongly the part drawn is drawn towards its end behind the vehicle
   * and towards its end ahead of it, and the part behind the live moment
   * towards its far end: at a share s of the line's length, slope × s +
   * offset, kept between 0 and 1. `FULL_STRENGTH` where a line does not
   * fade.
   */
  fadeBehindSlope: number;
  fadeBehindOffset: number;
  fadeAheadSlope: number;
  fadeAheadOffset: number;
  liveFadeBehindSlope: number;
  liveFadeBehindOffset: number;
  /**
   * 1 to leave out a line too low to be told from the ground where it is
   * seen against the sky (LOW_HEIGHT_PX); 0 to draw it all the same, as
   * for a path drawn about a frame center, which leaves Earth's mark and
   * would otherwise start tens of thousands of kilometers out with the
   * camera millions of kilometers away (frame-center-layer.ts).
   */
  skyRule: number;
}

/** A fade that leaves a line at full strength all along. */
export const FULL_STRENGTH = { slope: 0, offset: 1 } as const;

/** A part of a line that holds none of it: its start is after its end. */
export const NO_PART = { from: 2, to: -1 } as const;

/** A material for one line, with all of it drawn and none flown. */
export function trajectoryLineMaterial(
  line: DrawnLine,
  colors: LineColors,
): Material {
  return new Material({
    // The lines go in CesiumJS's pass for opaque things, where the order
    // they are drawn in is the order they were added. Where a line fades
    // its pixels are blended over what is drawn before it, the globe and
    // the lines under it, which the appearance asks for
    // (mission-layer.ts): CesiumJS's pass for translucent things would
    // sort the lines by their distance instead.
    translucent: false,
    fabric: {
      type: TYPE,
      uniforms: {
        flownColor: colors.flown,
        aheadColor: colors.ahead,
        casingColor: colors.casing,
        flownShare: 0,
        drawnFromShare: 0,
        drawnToShare: 1,
        liveFromShare: NO_PART.from,
        liveToShare: NO_PART.to,
        fadeBehindSlope: FULL_STRENGTH.slope,
        fadeBehindOffset: FULL_STRENGTH.offset,
        fadeAheadSlope: FULL_STRENGTH.slope,
        fadeAheadOffset: FULL_STRENGTH.offset,
        liveFadeBehindSlope: FULL_STRENGTH.slope,
        liveFadeBehindOffset: FULL_STRENGTH.offset,
        lineBaseM: lineBaseM(line) % LONGEST_DASH_PERIOD_M,
        lineStartM: line.startAlongM - lineBaseM(line),
        lengthM: line.lengthM,
        dashed: line.label.kind === "Predicted" ? 1 : 0,
        parted: line.label.approximate ? 1 : 0,
        lineWidth: LINE_WIDTH_PX,
        skyRule: 1,
      },
      source: SOURCE,
    },
  });
}

/** Where a line starts, rounded down to a whole number of SPAN_BASE_STEP_M. */
function lineBaseM(line: DrawnLine): number {
  return Math.floor(line.startAlongM / SPAN_BASE_STEP_M) * SPAN_BASE_STEP_M;
}

/**
 * Where each corner of a line is along it, where the material reads where
 * each pixel is. CesiumJS gives each span between two vertices four
 * corners of its own, the two at its start and then the two at its end,
 * and each corner a pair of numbers, `st`: how far along, which this
 * replaces, and which side, 0 or 1, which this keeps.
 *
 * A graphics card interpolates in 32-bit numbers, and as it interpolates
 * between a triangle's corners it loses a little more: the larger the
 * numbers, the more is lost. A share of a line 14 000 km long is good to
 * most of a meter that way, and a pixel covers less than half a meter with
 * a vehicle as the view center and the camera 500 m from it. So the place
 * along the line is given in two parts: the place of the span, a whole
 * number of SPAN_BASE_STEP_M meters along the trajectory counted from the
 * line's start, which is returned, one for each corner, for the attribute
 * SPAN_STEPS_ATTRIBUTE, and is rounded again in the material; and `st.s`,
 * the meters from there, which on Starship Flight 15 are under 20 km (its
 * longest span is 15 km). The two were first packed into `st` alone, the
 * span's place with the side: at 4096 m a step that moved the edges of a
 * line's core by a pixel here and there, and with steps large enough to
 * stop that the meters within a span frayed the ends of the dashes.
 */
export function placeAlongLine(
  line: DrawnLine,
  st: Record<number, number>,
): Float32Array {
  const shares = line.vertexLengthShares;
  const spanSteps = new Float32Array(4 * (shares.length - 1));
  const firstStep = lineBaseM(line) / SPAN_BASE_STEP_M;
  for (let span = 0; span + 1 < shares.length; span += 1) {
    const startM = (shares[span] ?? 0) * line.lengthM;
    const endM = (shares[span + 1] ?? 0) * line.lengthM;
    const steps = Math.floor((line.startAlongM + startM) / SPAN_BASE_STEP_M);
    const fromBaseM = line.startAlongM + startM - steps * SPAN_BASE_STEP_M;
    for (let corner = 4 * span; corner < 4 * span + 4; corner += 1) {
      const atEnd = corner % 4 >= 2;
      st[2 * corner] = atEnd ? fromBaseM + endM - startM : fromBaseM;
      spanSteps[corner] = steps - firstStep;
    }
  }
  return spanSteps;
}

/**
 * CesiumJS's vertex shader for a polyline drawn with a material, given as
 * `vertexShaderSource` of the appearance, with SPAN_STEPS_ATTRIBUTE handed
 * on to the material. Throws if the shader is not one this can add it to.
 */
export function trajectoryLineVertexShader(polylineShader: string): string {
  const added = polylineShader
    .replace(
      /^in vec2 st;$/m,
      `in vec2 st;\nin float ${SPAN_STEPS_ATTRIBUTE};\nout float ${SPAN_STEPS_VARYING};`,
    )
    .replace(
      /^(\s*)v_st\.s = st\.s;$/m,
      `$1v_st.s = st.s;\n$1${SPAN_STEPS_VARYING} = ${SPAN_STEPS_ATTRIBUTE};`,
    );
  if (added.split(SPAN_STEPS_VARYING).length !== 3) {
    throw new Error("CesiumJS's polyline shader is not the one expected.");
  }
  return added;
}
