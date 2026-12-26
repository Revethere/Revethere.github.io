// Animate the visible reveal at a consistent pace, even for very long posts.
const EXPAND_EASING = "cubic-bezier(0.25, 0.1, 0.25, 1)";
const COLLAPSE_EASING = "cubic-bezier(0.4, 0, 0.2, 1)";
const travelMs = (px) => Math.min(520, Math.round(320 + px * 0.18));
const collapseMs = (px) => Math.min(480, Math.round(280 + px * 0.1));
const postAnimations = new WeakMap();

// Page background tint, matched to whichever wallpaper this load got. The
// wallpaper is `Math.random()`d in mounted(), so this can only be resolved in
// the browser — a colour baked into the HTML would be wrong for eight of the
// nine wallpapers and would turn every build into a fresh diff.
const TINT_SAMPLE_FROM = 0.7; // average only the bottom 30% of the wallpaper
const TINT_SAT_BOOST = 3; // wallpapers average out near-grey; lift the hue
const TINT_SAT_MAX = 0.4;
// The page is meant to read as a page, so it stays near-white. The chrome that
// sits on the white cards fills with it too, which is why it is published at all.
const TINT_LIGHTNESS = 0.93;
// Everything that wants the same hue a step deeper reads this: the hero
// dissolves into it, and the chrome above goes to it on hover. Deeper than the
// page rather than equal to it — landing the fade on near-white made that last
// stretch the steepest change on the page.
//
// How much deeper is not a constant, because the dissolve is three bands in a
// row and only two of them share a slope. The fade carries the wallpaper up to
// this colour, its continuation past the fold holds that same slope, and the
// settle then takes it the rest of the way to the page over half the length.
// So the settle is the band that sets the pace: land too shallow and it has all
// of the remaining distance to cover in the shortest run, which does not read
// as a dissolve but as a sudden turn to white at the foot of the hero. Land it
// deep enough to match the other two and the three become one slope.
//
// Matching them puts the landing at a weighted mean of the wallpaper and the
// page, weighted by the two band lengths. That is where 0.85 came from — for
// the bottom of a mid-tone photograph it is the match to within 0.002, and
// every mid-tone wallpaper still lands there. A dark one cannot: its band would
// have had to climb from 0.11. So the match is computed rather than pinned.
//
//   (wallpaper -> deep) over the fade == (deep -> page) over the settle
//
// --hero-fade-band is twice --hero-settle-band; change one and this constant
// has to follow it.
const TINT_DEEP_SLOPE_WEIGHT = 2;
const TINT_DEEP_LIGHTNESS = 0.85;
// What has to stay put as the landing goes dark is the chroma, not the
// saturation: HSL measures saturation against lightness, so holding the
// percentage while the lightness falls multiplies how coloured the result
// reads. The same 40% that is a whisper at 0.85 reads more than twice as
// coloured at 0.67 — and a band is a single colour painted across a bottom edge
// that is rarely one colour, so a wallpaper whose bottom is brown on the left
// and red on the right gets a stripe that matches neither. This is the budget
// the ceiling has always spent, and everything deeper spends the same.
const TINT_DEEP_CHROMA =
    TINT_SAT_MAX * Math.min(TINT_DEEP_LIGHTNESS, 1 - TINT_DEEP_LIGHTNESS);
// The four rings behind the title, in degrees either side of the sampled hue —
// one offset per ring, in the order they are stacked. They are the page's own
// hue family stepped away from itself, which is what lets four rings read as
// four colours without any of them leaving that family. Spread further and they
// stop being neighbours; spread less and they read as the single flat tone they
// were before.
const LOOP_HUE_OFFSETS = [-45, -15, 15, 45];
// Yellow is the one band where a pale tint reads as dirt: yellow at this
// lightness and a middling chroma is beige, and beige over a photograph looks
// like a smudge rather than a veil. So hues in the band are walked a fraction of
// the way towards blue — 240, which the walk can never reach — and the chroma
// follows at half that, which is what clears the beige. Green is what the walk
// passes through on the way, and green at this lightness reads as clean; what
// the correction is not allowed to do is arrive.
//
// The band is yellow proper (60) and the shoulders either side of it, which
// fade the correction out at 25 and at 95 so the four rings stay one family —
// a ring outside the band is left exactly as it was.
const LOOP_YELLOW_BAND = [25, 95];
const LOOP_YELLOW_TO_BLUE = 0.2;

// The hue in the band, walked towards blue, with how deep into the band it was —
// which is how much of the walk it got, and how much chroma to take with it.
function coolYellow(hue) {
    const [from, to] = LOOP_YELLOW_BAND;
    if (hue < from || hue > to) return { hue, yellowness: 0 };
    const yellowness =
        hue <= 60 ? (hue - from) / (60 - from) : (to - hue) / (to - 60);
    return {
        hue: (hue + (240 - hue) * LOOP_YELLOW_TO_BLUE * yellowness + 360) % 360,
        yellowness,
    };
}
// How concentrated the picture's hues have to be before its direction is worth
// following. Under this the picture has no tone to follow — a photograph of many
// colours averages to none — and the rings stay with the hue the page is already
// using, which at least agrees with everything else on the screen.
const LOOP_HUE_CONFIDENCE = 0.5;
// A floor under the rings' chroma. This is the one place the sample is allowed
// to be pushed past what the picture holds: a wallpaper of one grey has a real
// lean and almost no saturation, and four grey rings are the flat tone this
// exists to avoid. The floor lifts the lean it has; it does not invent one.
const LOOP_SAT_MIN = 0.22;

// One colour as HSL, with the hue as a fraction of a turn. Both samplers below
// need this and neither wants its own copy of it.
function hslOf(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const lightness = (max + min) / 2;
    let hue = 0;
    let saturation = 0;
    if (max !== min) {
        const delta = max - min;
        saturation =
            lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
        if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
        else if (max === g) hue = ((b - r) / delta + 2) / 6;
        else hue = ((r - g) / delta + 4) / 6;
    }
    return { hue, saturation, lightness };
}

// Average the sample down to one colour, then rebuild it as a tint: keep the
// hue, lift the saturation, and set the lightness — pinned near-white for the
// page, and a rise above the sample for the deeper one, which is the whole
// point of that one existing. Without the lift the hue disappears into the
// white and every wallpaper lands on the same near-grey.
function tintFromPixels(data) {
    let r = 0;
    let g = 0;
    let b = 0;
    const count = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
    }
    const { hue, saturation, lightness } = hslOf(
        r / count / 255,
        g / count / 255,
        b / count / 255
    );

    const s = Math.min(saturation * TINT_SAT_BOOST, TINT_SAT_MAX);
    const h = Math.round(hue * 360);
    // The match, running into the ceiling — which only bites on the lightest
    // wallpapers, where what is left of the run is too short to read either way.
    const deep = Math.min(
        (TINT_DEEP_SLOPE_WEIGHT * TINT_LIGHTNESS + lightness) /
            (TINT_DEEP_SLOPE_WEIGHT + 1),
        TINT_DEEP_LIGHTNESS
    );
    // The budget, spent against that landing rather than declared as a
    // percentage — which is what keeps the band from announcing a colour.
    const deepSat = Math.min(s, TINT_DEEP_CHROMA / Math.min(deep, 1 - deep));
    return {
        deep: `hsl(${h}, ${Math.round(deepSat * 100)}%, ${Math.round(deep * 100)}%)`,
        page: `hsl(${h}, ${Math.round(s * 100)}%, ${Math.round(TINT_LIGHTNESS * 100)}%)`,
        // Also handed on for the rings: they walk a hue around, and when the
        // whole picture has no direction of its own to follow, this is the one
        // they fall back to.
        hue: h,
    };
}

// The rings read the whole picture, not the bottom slice the page is matched to:
// they sit over its middle, and what they should echo is the picture itself.
//
// The whole picture cannot be read the way the slice is. Averaging it in RGB
// first lets its colours cancel, and what is left is not a weaker version of the
// picture's hue but a different one — a pale warm portrait averages to a
// near-neutral that lands on blue. So the hues go round as unit vectors, each
// pixel weighted by the colour it actually carries, which points at the
// direction the picture leans in instead of the sum of everything in it.
//
// `confidence` is how much those hues agreed: 1 when they all point the same
// way, 0 when the picture has no direction at all. It is what separates a grey
// wallpaper — one colour, thinly held, which is exactly the case worth reading
// and worth colouring — from a photograph of many colours that average to none.
function hueOfPixels(data) {
    let x = 0;
    let y = 0;
    let weight = 0;
    let saturation = 0;
    const count = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
        const { hue, saturation: s } = hslOf(
            data[i] / 255,
            data[i + 1] / 255,
            data[i + 2] / 255
        );
        saturation += s;
        // Squared, so a pixel that hardly carries a colour hardly gets a vote —
        // near-grey pixels have a hue, and no business having one.
        const w = s * s;
        const angle = hue * Math.PI * 2;
        x += w * Math.cos(angle);
        y += w * Math.sin(angle);
        weight += w;
    }
    let hue = Math.atan2(y, x) / (Math.PI * 2);
    if (hue < 0) hue += 1;
    return {
        hue: Math.round(hue * 360),
        saturation: saturation / count,
        confidence: weight ? Math.hypot(x, y) / weight : 0,
    };
}

mixins.home = {
    mounted() {
        let background = this.$refs.homeBackground;
        let images = background.dataset.images.split(",");
        let id = Math.floor(Math.random() * images.length);
        this.showWallpaper(background, images[id]);
        this.menuColor = true;
    },
    methods: {
        homeClick() {
            window.scrollTo({ top: window.innerHeight, behavior: "smooth" });
        },
        // Sets the wallpaper and tints the page to match it.
        //
        // One request feeds both consumers. The tint is sampled from the
        // picture's own pixels, which are only readable when the response is a
        // CORS one, and the stylesheet is then pointed at those same bytes —
        // an object URL — instead of being handed the remote URL and fetching
        // the wallpaper a second time. That matters twice over: it halves the
        // bytes the visitor downloads, and a plain request for a URL that was
        // cached as a CORS response (or the reverse) is refused outright, so
        // two requests for one picture were also the thing standing between the
        // page and a working tint.
        //
        // Only the bottom slice of the wallpaper matters: that is the part the
        // fade dissolves into the page, so it is the part the background has to
        // agree with.
        async showWallpaper(element, url) {
            try {
                const response = await fetch(url, { mode: "cors" });
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const blob = await response.blob();
                const picture = await createImageBitmap(blob);
                try {
                    const size = 32;
                    const canvas = document.createElement("canvas");
                    canvas.width = size;
                    canvas.height = size;
                    const ctx = canvas.getContext("2d");
                    ctx.drawImage(
                        picture,
                        0,
                        picture.height * TINT_SAMPLE_FROM,
                        picture.width,
                        picture.height * (1 - TINT_SAMPLE_FROM),
                        0,
                        0,
                        size,
                        size
                    );
                    // Published as variables rather than written straight onto
                    // backgroundColor, because more than one thing reads them:
                    // body paints --page-bg, the hero's dissolve layer and the
                    // chrome on the cards read --tint-deep. One sample, one hue,
                    // so nothing can end up disagreeing about the colour.
                    const tint = tintFromPixels(
                        ctx.getImageData(0, 0, size, size).data
                    );
                    // Seasonal styles supply their own page and card tints.
                    if (!["christmas", "halloween"].includes(document.documentElement.dataset.siteTheme)) {
                        document.body.style.setProperty("--page-bg", tint.page);
                        document.body.style.setProperty("--tint-deep", tint.deep);
                    }
                    // The rings again, off the whole picture this time.
                    ctx.clearRect(0, 0, size, size);
                    ctx.drawImage(picture, 0, 0, picture.width, picture.height, 0, 0, size, size);
                    const whole = hueOfPixels(
                        ctx.getImageData(0, 0, size, size).data
                    );
                    const hue =
                        whole.confidence < LOOP_HUE_CONFIDENCE
                            ? tint.hue
                            : whole.hue;
                    const saturation = Math.max(whole.saturation, LOOP_SAT_MIN);
                    LOOP_HUE_OFFSETS.forEach((offset, i) => {
                        const ring = coolYellow((hue + offset + 360) % 360);
                        // The walk, and the chroma it takes with it.
                        const ringSat =
                            saturation *
                            (1 - LOOP_YELLOW_TO_BLUE * ring.yellowness * 0.5);
                        document.body.style.setProperty(
                            `--loop-${i + 1}-h`,
                            Math.round(ring.hue)
                        );
                        document.body.style.setProperty(
                            `--loop-${i + 1}-s`,
                            `${Math.round(ringSat * 100)}%`
                        );
                    });
                } finally {
                    picture.close?.();
                }
                // Kept alive for the page's lifetime: the stylesheet decodes it
                // lazily, so revoking it here would blank the wallpaper.
                element.style.backgroundImage = `url('${URL.createObjectURL(blob)}')`;
            } catch (e) {
                // A bucket that does not allow this origin, or a network blip,
                // must not cost the visitor the picture itself: let the
                // stylesheet fetch it directly and keep the default background.
                element.style.backgroundImage = `url('${url}')`;
            }
        },
        toggleExpand(event) {
            const post = event.target.closest(".post");
            const desc = post?.querySelector(".description");
            if (!desc) return;

            const moreBtn = post.querySelector(".more-center");
            const opening = !desc.classList.contains("expanded");
            const animate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
                typeof desc.animate === "function";
            // Read the visible height before cancelling so a quick reversal
            // continues from the current frame rather than either endpoint.
            const start = animate ? desc.getBoundingClientRect() : null;
            postAnimations.get(desc)?.cancel();
            postAnimations.delete(desc);

            desc.classList.remove("collapsing");
            desc.classList.toggle("expanded", opening);
            moreBtn.classList.toggle("expanded", opening);
            moreBtn.querySelector(".more-text").textContent = opening ? "COLLAPSE" : "MORE";
            if (!animate) return;

            const target = desc.getBoundingClientRect().height;
            // Don't spend the first few frames racing through the only part
            // the reader can see. For long posts, finish just below the fold;
            // the rest takes its natural height once the animation releases.
            const end = opening
                ? Math.min(target, Math.max(start.height + 120, window.innerHeight - start.top + 96))
                : target;
            const distance = Math.abs(end - start.height);
            if (distance < 1) return;

            // Keep full text visible through closing. Animate an actual height
            // so swapping to shorter content doesn't snap the starting size.
            if (!opening) desc.classList.add("collapsing");
            const animation = desc.animate(
                { height: [`${start.height}px`, `${end}px`], maxHeight: ["none", "none"] },
                {
                    duration: opening ? travelMs(distance) : collapseMs(distance),
                    easing: opening ? EXPAND_EASING : COLLAPSE_EASING,
                    fill: "both",
                }
            );
            postAnimations.set(desc, animation);
            animation.onfinish = () => {
                if (postAnimations.get(desc) !== animation) return;
                postAnimations.delete(desc);
                desc.classList.remove("collapsing");
                animation.cancel(); // release the fixed height after committing the CSS state
            };
        },
    },
};
