mixins.preview = {
    data() {
        return { previewShow: false };
    },
    created() {
        this.renderers.push(this.preview);
    },
    methods: {
        preview() {
            const preview = this.$refs.preview;
            const content = this.$refs.previewContent;
            if (!preview || !content || preview.dataset.ready) return;
            preview.dataset.ready = "true";

            const previous = preview.querySelector(".preview-prev");
            const next = preview.querySelector(".preview-next");
            const closeButton = preview.querySelector(".preview-close");
            const footer = preview.querySelector(".preview-footer");
            const thumbnails = preview.querySelector(".preview-thumbnails");
            const status = preview.querySelector(".preview-status");
            const thumbnailNav = preview.querySelector(".preview-thumbnail-nav");
            const thumbnailPrevious = preview.querySelector(".preview-thumbnails-prev");
            const thumbnailNext = preview.querySelector(".preview-thumbnails-next");
            let images = [];
            let index = 0;
            let oldOverflow;
            let oldBodyOverflow;
            let lastFocus;
            const source = (image) => image.currentSrc || image.src;
            const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
            let imageAnimation;
            let imageVersion = 0;
            const updateThumbnailButtons = () => {
                const first = thumbnails.firstElementChild;
                const last = thumbnails.lastElementChild;
                if (!first || !last) return;
                const strip = thumbnails.getBoundingClientRect();
                const start = first.getBoundingClientRect();
                const end = last.getBoundingClientRect();
                // The strip has end spacers for centring. Bound browsing to the
                // first/last image centres rather than to those empty spacers.
                thumbnailPrevious.disabled = start.left + start.width / 2 >= strip.left + strip.width / 2 - 2;
                thumbnailNext.disabled = end.left + end.width / 2 <= strip.left + strip.width / 2 + 2;
            };
            const layoutThumbnails = () => {
                if (!this.previewShow || images.length < 2) return;
                const size = parseFloat(getComputedStyle(thumbnails).getPropertyValue("--thumbnail-size"));
                const gap = parseFloat(getComputedStyle(thumbnails).gap);
                const overflow = images.length * size + (images.length - 1) * gap + 8 > thumbnailNav.clientWidth;
                thumbnailNav.classList.toggle("has-overflow", overflow);
                thumbnailPrevious.hidden = thumbnailNext.hidden = !overflow;
            };
            const centerThumbnail = (smooth = false) => {
                const active = thumbnails.children[index];
                if (!active) return;
                const strip = thumbnails.getBoundingClientRect();
                const item = active.getBoundingClientRect();
                thumbnails.scrollTo({
                    left: thumbnails.scrollLeft + item.left + item.width / 2 - strip.left - strip.width / 2,
                    behavior: smooth && !reducedMotion.matches ? "smooth" : "instant",
                });
            };

            const show = (position, origin = null) => {
                if (position < 0 || position >= images.length) return;
                if (!origin && position === index) return;
                const direction = position > index ? 1 : -1;
                const version = ++imageVersion;
                imageAnimation?.cancel();
                content.style.opacity = "0";
                index = position;
                const image = images[index];
                content.alt = image.alt;
                content.referrerPolicy = image.referrerPolicy;
                content.src = source(image);
                previous.disabled = index === 0;
                next.disabled = index === images.length - 1;
                status.textContent = `${index + 1} / ${images.length}`;
                [...thumbnails.children].forEach((button, i) => {
                    if (i === index) button.setAttribute("aria-current", "true");
                    else button.removeAttribute("aria-current");
                });
                layoutThumbnails();
                centerThumbnail(!origin);
                updateThumbnailButtons();
                // Decode before animating so slow images never flash the previous
                // source. A version guard keeps rapid navigation on the latest image.
                const reveal = () => {
                    if (version !== imageVersion || !this.previewShow) return;
                    content.style.opacity = "";
                    if (reducedMotion.matches) return;
                    const target = content.getBoundingClientRect();
                    let transform = `translateX(${direction * 24}px) scale(0.98)`;
                    if (origin && target.width && target.height) {
                        const x = origin.left + origin.width / 2 - target.left - target.width / 2;
                        const y = origin.top + origin.height / 2 - target.top - target.height / 2;
                        const scale = Math.max(0.08, Math.min(1, origin.width / target.width, origin.height / target.height));
                        transform = `translate(${x}px, ${y}px) scale(${scale})`;
                    }
                    imageAnimation = content.animate([
                        { opacity: 0, transform },
                        { opacity: 1, transform: "translate(0, 0) scale(1)" },
                    ], { duration: origin ? 320 : 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
                };
                content.decode().catch(() => {}).then(reveal);
            };

            const close = () => {
                if (!this.previewShow) return;
                this.previewShow = false;
                ++imageVersion;
                imageAnimation?.cancel();
                content.style.opacity = "";
                document.documentElement.style.overflow = oldOverflow;
                document.body.style.overflow = oldBodyOverflow;
                if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
            };

            // Keep delegation for photos appended by the Moments stream. Only
            // article body images form a gallery; avatars and other page images
            // retain their existing single-image preview.
            document.addEventListener("click", (event) => {
                const image = event.target instanceof Element ? event.target.closest("img") : null;
                if (!image || preview.contains(image)) return;
                event.preventDefault();
                const origin = image.getBoundingClientRect();
                const article = image.closest(".article .content");
                images = article ? [...article.querySelectorAll("img")] : [image];
                const multiple = images.length > 1;
                preview.classList.toggle("is-gallery", multiple);
                previous.hidden = next.hidden = footer.hidden = !multiple;
                thumbnails.replaceChildren();
                if (multiple) {
                    images.forEach((photo, i) => {
                        const button = document.createElement("button");
                        button.type = "button";
                        button.className = "preview-thumbnail";
                        button.setAttribute("aria-label", `查看第 ${i + 1} 张图片${photo.alt ? `：${photo.alt}` : ""}`);
                        const thumbnail = document.createElement("img");
                        thumbnail.alt = "";
                        thumbnail.referrerPolicy = photo.referrerPolicy;
                        thumbnail.src = source(photo);
                        thumbnail.draggable = false;
                        button.append(thumbnail);
                        button.addEventListener("click", () => show(i));
                        thumbnails.append(button);
                    });
                }
                lastFocus = document.activeElement;
                oldOverflow = document.documentElement.style.overflow;
                oldBodyOverflow = document.body.style.overflow;
                document.documentElement.style.overflow = "hidden";
                document.body.style.overflow = "hidden";
                this.previewShow = true;
                show(images.indexOf(image), origin);
                closeButton.focus({ preventScroll: true });
            });

            const browseThumbnails = (direction) => {
                const first = thumbnails.firstElementChild;
                const last = thumbnails.lastElementChild;
                if (!first || !last) return;
                const strip = thumbnails.getBoundingClientRect();
                const centre = strip.left + strip.width / 2;
                const start = thumbnails.scrollLeft + first.getBoundingClientRect().left + first.offsetWidth / 2 - centre;
                const end = thumbnails.scrollLeft + last.getBoundingClientRect().left + last.offsetWidth / 2 - centre;
                thumbnails.scrollTo({
                    left: Math.max(start, Math.min(end, thumbnails.scrollLeft + direction * thumbnails.clientWidth * 0.8)),
                    behavior: reducedMotion.matches ? "instant" : "smooth",
                });
            };
            thumbnailPrevious.addEventListener("click", () => browseThumbnails(-1));
            thumbnailNext.addEventListener("click", () => browseThumbnails(1));
            thumbnails.addEventListener("scroll", updateThumbnailButtons, { passive: true });
            previous.addEventListener("click", () => show(index - 1));
            next.addEventListener("click", () => show(index + 1));
            closeButton.addEventListener("click", close);
            preview.addEventListener("click", (event) => {
                // Navigation and the strip must never dismiss the overlay.
                if (!event.target.closest("button, .preview-footer")) close();
            });
            document.addEventListener("keydown", (event) => {
                if (!this.previewShow) return;
                if (event.key === "Escape") {
                    event.preventDefault();
                    close();
                } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                    event.preventDefault();
                    show(index + (event.key === "ArrowLeft" ? -1 : 1));
                } else if (event.key === "Tab") {
                    const buttons = [...preview.querySelectorAll("button")].filter(
                        (button) => !button.disabled && button.getClientRects().length > 0
                    );
                    const current = buttons.indexOf(document.activeElement);
                    event.preventDefault();
                    buttons[(current + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
                }
            });
            // Responsive CSS handles viewport changes without closing a gallery.
            window.addEventListener("resize", () => {
                if (!this.previewShow) return;
                if (images.length === 1) close();
                else {
                    layoutThumbnails();
                    centerThumbnail();
                    updateThumbnailButtons();
                }
            });
        },
    },
};
