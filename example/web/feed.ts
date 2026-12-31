import { nextTick, ref, shallowRef, watch } from 'vue';

function observeSize(element: HTMLElement, resize: () => void) {
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
}

// Layout and incoming events are independent. A change of viewport or dock
// height can move the last reply without changing any of the model data.
export function useFeed(revision: () => number, observe = observeSize) {
    const feed = shallowRef<HTMLElement>();
    const pinned = ref(true);
    function position() {
        const el = feed.value;
        if (el) pinned.value = el.scrollHeight - el.clientHeight - el.scrollTop < 70;
    }
    function update() {
        const el = feed.value;
        if (!el) return;
        if (pinned.value) el.scrollTop = el.scrollHeight;
        else if (el.scrollHeight <= el.clientHeight) pinned.value = true;
    }
    function follow() {
        pinned.value = true;
        void nextTick(update);
    }
    watch(revision, update, { flush: 'post' });
    watch(
        feed,
        (element, _, cleanup) => {
            if (element) cleanup(observe(element, update));
        },
        { flush: 'post' },
    );
    return { feed, pinned, position, follow };
}
