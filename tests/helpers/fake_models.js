// Minimal in-memory stand-in for the Mongoose models used by the payment
// service. It supports exactly what the service needs (find/findOne/findById,
// updateOne, create, save, unique indexes with E11000 and transactions that
// roll back on error), so payment logic can be tested without MongoDB.

let id_counter = 0;

function next_id(prefix) {
    id_counter += 1;
    return `${prefix}${id_counter}`;
}

function same(a, b) {
    if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
    return String(a) === String(b);
}

function matches(doc, filter) {
    return Object.entries(filter).every(([key, condition]) => {
        if (key === "$or") {
            return condition.some((sub) => matches(doc, sub));
        }

        const value = doc[key];

        if (
            condition !== null &&
            typeof condition === "object" &&
            !(condition instanceof Date) &&
            Object.keys(condition).some((k) => k.startsWith("$"))
        ) {
            return Object.entries(condition).every(([op, expected]) => {
                if (op === "$ne") return expected === null ? (value !== null && value !== undefined) : !same(value, expected);
                if (op === "$in") return expected.some((item) => same(item, value));
                if (op === "$exists") return expected ? value !== undefined : value === undefined;
                if (op === "$gte") return value != null && value >= expected;
                if (op === "$lte") return value != null && value <= expected;
                if (op === "$lt") return value != null && value < expected;
                if (op === "$gt") return value != null && value > expected;
                if (op === "$elemMatch") return true;
                throw new Error(`Fake model: unsupported operator ${op}`);
            });
        }

        if (condition === null) return value === null || value === undefined;

        return same(value, condition);
    });
}

function duplicate_error() {
    const error = new Error("E11000 duplicate key error");
    error.code = 11000;
    return error;
}

function create_model({ prefix, defaults = () => ({}), unique = [] }) {
    const store = [];

    class Model {
        constructor(fields = {}) {
            Object.assign(this, structuredClone(defaults()), fields);
            if (!this._id) this._id = next_id(prefix);
        }

        async save() {
            const data = {};
            for (const key of Object.keys(this)) data[key] = this[key];

            for (const rule of unique) {
                const clash = store.find((other) =>
                    !same(other._id, data._id) &&
                    (!rule.when || (rule.when(data) && rule.when(other))) &&
                    rule.fields.every((field) => data[field] !== undefined && data[field] !== null) &&
                    rule.fields.every((field) => same(other[field], data[field]))
                );

                if (clash) throw duplicate_error();
            }

            const now = new Date();
            if (!data.createdAt) {
                data.createdAt = now;
                this.createdAt = now;
            }
            data.updatedAt = now;
            this.updatedAt = now;

            const index = store.findIndex((item) => same(item._id, data._id));
            const copy = structuredClone(data);
            if (index >= 0) store[index] = copy; else store.push(copy);

            return this;
        }

        static _store() { return store; }
        static _hydrate(data) { return Object.assign(new Model({}), structuredClone(data)); }

        static findOne(filter = {}) {
            return new Query(() => {
                const found = store.find((doc) => matches(doc, filter));
                return found ? Model._hydrate(found) : null;
            });
        }

        static findById(id) {
            return Model.findOne({ _id: id });
        }

        static find(filter = {}) {
            const query = new Query(() => {
                let results = store.filter((doc) => matches(doc, filter));
                if (query._sort) {
                    const [[field, dir]] = Object.entries(query._sort);
                    results = [...results].sort((a, b) => (a[field] > b[field] ? 1 : -1) * dir);
                }
                if (query._limit) results = results.slice(0, query._limit);
                return results.map((doc) => Model._hydrate(doc));
            });
            return query;
        }

        static async create(fields) {
            const doc = new Model(fields);
            await doc.save();
            return doc;
        }

        static async updateOne(filter, update) {
            const doc = store.find((item) => matches(item, filter));
            if (!doc) return { matchedCount: 0, modifiedCount: 0 };
            if (update.$set) {
                Object.assign(doc, structuredClone(update.$set));
                doc.updatedAt = new Date();
            }
            return { matchedCount: 1, modifiedCount: 1 };
        }

        static async updateMany(filter, update) {
            const docs = store.filter((item) => matches(item, filter));
            for (const doc of docs) {
                if (update.$set) {
                    Object.assign(doc, structuredClone(update.$set));
                    doc.updatedAt = new Date();
                }
            }
            return { matchedCount: docs.length, modifiedCount: docs.length };
        }

        static async countDocuments(filter = {}) {
            return store.filter((doc) => matches(doc, filter)).length;
        }
    }

    class Query {
        constructor(executor) { this.executor = executor; }
        select() { return this; }
        session() { return this; }
        populate() { return this; }
        lean() { return this; }
        sort(value) { this._sort = value; return this; }
        skip() { return this; }
        limit(value) { this._limit = value; return this; }
        then(resolve, reject) {
            return Promise.resolve().then(() => this.executor()).then(resolve, reject);
        }
    }

    return Model;
}

function create_fake_database() {
    const Payment = create_model({
        prefix: "pay_",
        defaults: () => ({
            provider: "kashier",
            currency: "EGP",
            status: "pending",
            processed_webhook_events: [],
            refunded_amount: 0,
            review_required: false,
            checkout_url: null,
            provider_order_id: null,
            last_reconciled_at: null
        }),
        unique: [
            { fields: ["merchant_order_id"] },
            { fields: ["provider_transaction_id"] },
            { fields: ["provider_session_id"] },
            { fields: ["student", "course"], when: (doc) => doc.status === "pending" }
        ]
    });

    const Subscription = create_model({
        prefix: "sub_",
        defaults: () => ({ status: "active", expires_at: null, revoked_at: null, revoked_reason: null }),
        unique: [{ fields: ["student", "course"] }]
    });

    const PaymentWebhookEvent = create_model({
        prefix: "evt_",
        unique: [{ fields: ["event", "transaction_id", "status"] }]
    });

    const User = create_model({ prefix: "usr_" });
    const Course = create_model({ prefix: "crs_" });
    const Class = create_model({ prefix: "cls_" });

    function with_transactions(mongoose) {
        const stores = [Payment, Subscription, PaymentWebhookEvent];

        mongoose.startSession = async () => ({
            async withTransaction(callback) {
                const snapshot = stores.map((model) => structuredClone(model._store()));

                try {
                    await callback();
                } catch (error) {
                    stores.forEach((model, index) => {
                        model._store().length = 0;
                        model._store().push(...snapshot[index]);
                    });
                    throw error;
                }
            },
            async endSession() {}
        });
    }

    return {
        models: { Payment, Subscription, PaymentWebhookEvent, User, Course, Class },
        with_transactions
    };
}

module.exports = { create_fake_database };
