export function createReadCache({ read, ttlMs, maxStaleMs = ttlMs * 4, retryMs = 5000, now = Date.now, }) {
    let hasValue = false;
    let value;
    let readAt = 0;
    let retryAt = 0;
    let revision = 0;
    let flight;
    function publish(next) {
        value = next;
        hasValue = true;
        readAt = now();
        retryAt = 0;
        revision += 1;
    }
    function refresh() {
        if (flight)
            return flight;
        const started = revision;
        const current = new Promise((resolve) => resolve(read()))
            .then((next) => {
            if (revision !== started)
                return value;
            publish(next);
            return next;
        })
            .catch((error) => {
            retryAt = now() + retryMs;
            throw error;
        })
            .finally(() => {
            if (flight === current)
                flight = undefined;
        });
        flight = current;
        return current;
    }
    return {
        get() {
            const age = now() - readAt;
            if (hasValue && age < ttlMs)
                return Promise.resolve(value);
            if (hasValue && age < maxStaleMs) {
                if (!flight && now() >= retryAt)
                    refresh().catch(() => { });
                return Promise.resolve(value);
            }
            return refresh();
        },
        set: publish,
    };
}
