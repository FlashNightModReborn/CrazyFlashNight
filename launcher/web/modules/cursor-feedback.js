var CursorFeedback = (function() {
    var lastState = "";
    var lastActive = null;
    var hoverTarget = null;
    var pressed = false;
    var stateCache = (typeof WeakMap === "function") ? new WeakMap() : null;
    var pendingMoveTarget = null;
    var moveRaf = 0;

    function isDisabledControl(node) {
        if (!node) return false;
        if (node.disabled === true) return true;
        if (node.getAttribute("aria-disabled") === "true") return true;
        if (node.getAttribute("data-entity-actionable") === "false") return true;
        return false;
    }

    function closestInteractive(node) {
        while (node && node !== document && node.nodeType === 1) {
            if (node.getAttribute("data-cursor-state")) {
                return isDisabledControl(node) ? null : node;
            }
            if (node.hasAttribute("data-key")) {
                return isDisabledControl(node) ? null : node;
            }
            var tag = node.tagName ? node.tagName.toLowerCase() : "";
            if (tag === "button" || tag === "a" || tag === "input" || tag === "select" || tag === "textarea") {
                return isDisabledControl(node) ? null : node;
            }
            var role = node.getAttribute("role");
            if (role === "button" || role === "tab" || role === "menuitem") {
                return isDisabledControl(node) ? null : node;
            }
            if ((role === "option" || role === "gridcell" || role === "listitem")
                    && (node.getAttribute("data-entity-actionable") === "true"
                        || node.hasAttribute("data-workbench-key")
                        || node.hasAttribute("data-audio-cue"))) {
                return isDisabledControl(node) ? null : node;
            }
            if (node.getAttribute("data-entity-actionable") === "true"
                    || node.classList.contains("is-dragging")
                    || node.hasAttribute("data-workbench-drag")) {
                return isDisabledControl(node) ? null : node;
            }
            node = node.parentElement;
        }
        return null;
    }

    function stateFromTarget(target) {
        if (!target) return "normal";
        if (document.body && document.body.classList && document.body.classList.contains("workbench-dragging")) {
            return "grab";
        }
        if (target.classList && target.classList.contains("is-dragging")) {
            return "grab";
        }
        var explicit = target.getAttribute("data-cursor-state");
        if (explicit) return explicit;

        var cursor = "";
        try { cursor = window.getComputedStyle(target).cursor || ""; } catch(e) {}
        switch (cursor) {
            case "grab":
            case "grabbing":
            case "move":
                return "grab";
            case "crosshair":
                return "attack";
            case "not-allowed":
            case "default":
                return "normal";
            case "pointer":
            case "help":
            default:
                return "hoverGrab";
        }
    }

    function send(state, active, reason) {
        state = state || "normal";
        active = !!active;
        if (state === lastState && active === lastActive) return;
        lastState = state;
        lastActive = active;
        if (typeof Bridge !== "undefined" && Bridge && typeof Bridge.send === "function") {
            Bridge.send({
                type: "cursorFeedback",
                state: state,
                active: active,
                reason: reason || "event"
            });
        }
    }

    function updateFromEvent(event, reason) {
        updateFromTarget(event ? event.target : null, reason);
    }

    function updateFromTarget(target, reason) {
        hoverTarget = closestInteractive(target);
        if (!hoverTarget) {
            pressed = false;
            send("normal", false, reason);
            return;
        }

        var state = stateFromTarget(hoverTarget);
        if (pressed && state === "hoverGrab") state = "click";
        send(state, true, reason);
    }

    function reset(reason) {
        hoverTarget = null;
        pressed = false;
        send("normal", false, reason || "reset");
    }

    document.addEventListener("mouseover", function(event) {
        updateFromEvent(event, "mouseover");
    }, true);

    document.addEventListener("mousemove", function(event) {
        pendingMoveTarget = event.target;
        if (moveRaf) return;
        moveRaf = requestAnimationFrame(function() {
            moveRaf = 0;
            var next = closestInteractive(pendingMoveTarget);
            if (next !== hoverTarget) updateFromTarget(pendingMoveTarget, "mousemove_target");
        });
    }, true);

    document.addEventListener("mouseout", function(event) {
        if (!event.relatedTarget || event.relatedTarget === document || event.relatedTarget === document.documentElement) {
            reset("mouseout_document");
        }
    }, true);

    document.addEventListener("mousedown", function(event) {
        if (event.button !== 0) return;
        pressed = true;
        updateFromEvent(event, "mousedown");
    }, true);

    document.addEventListener("mouseup", function(event) {
        if (event.button !== 0) return;
        pressed = false;
        updateFromEvent(event, "mouseup");
    }, true);

    window.addEventListener("blur", function() { reset("blur"); });
    document.addEventListener("visibilitychange", function() {
        if (document.hidden) reset("hidden");
    });

    return {
        reset: reset
    };
})();
