export const SHARE_PATH = "/add";

const SHARE_FIELDS = ["title", "text", "url"] as const;

export const shareHref = (form: FormData): string => {
	const shared = new URLSearchParams();

	for (const field of SHARE_FIELDS) {
		const value = form.get(field);

		if (value !== null && !(value instanceof File) && value.trim() !== "") {
			shared.set(field, value);
		}
	}

	return `${SHARE_PATH}#${shared.toString()}`;
};
