import type { Html } from "@effect/ui/html";

const stroked = <M>(h: Html.H<M>, size: number, strokeWidth: string) =>
	h.svg.attrs({
		width: String(size),
		height: String(size),
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		"stroke-width": strokeWidth,
		"stroke-linecap": "round",
		"stroke-linejoin": "round",
		"aria-hidden": "true",
	});

const filled = <M>(h: Html.H<M>, size: number) =>
	h.svg.attrs({
		width: String(size),
		height: String(size),
		viewBox: "0 0 24 24",
		fill: "currentColor",
		"aria-hidden": "true",
	});

export const shelfIcon = <M>(h: Html.H<M>, size = 20) =>
	stroked(h, size, "1.7").children(
		h.path.attr(
			"d",
			"M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"
		)
	);

export const deskIcon = <M>(h: Html.H<M>, size = 20) =>
	stroked(h, size, "1.7").children(
		h.polyline.attr("points", "22 12 16 12 14 15 10 15 8 12 2 12"),
		h.path.attr(
			"d",
			"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"
		)
	);

export const backIcon = <M>(h: Html.H<M>, size = 20) =>
	stroked(h, size, "1.8").children(h.path.attr("d", "m15 18-6-6 6-6"));

export const contentsIcon = <M>(h: Html.H<M>, size = 20) =>
	stroked(h, size, "1.7").children(
		h.line.attrs({ x1: "8", x2: "21", y1: "6", y2: "6" }),
		h.line.attrs({ x1: "8", x2: "21", y1: "12", y2: "12" }),
		h.line.attrs({ x1: "8", x2: "21", y1: "18", y2: "18" }),
		h.circle.attrs({
			cx: "4",
			cy: "6",
			r: "1",
			fill: "currentColor",
			stroke: "none",
		}),
		h.circle.attrs({
			cx: "4",
			cy: "12",
			r: "1",
			fill: "currentColor",
			stroke: "none",
		}),
		h.circle.attrs({
			cx: "4",
			cy: "18",
			r: "1",
			fill: "currentColor",
			stroke: "none",
		})
	);

export const moreIcon = <M>(h: Html.H<M>, size = 20) =>
	filled(h, size).children(
		h.circle.attrs({ cx: "5", cy: "12", r: "1.7" }),
		h.circle.attrs({ cx: "12", cy: "12", r: "1.7" }),
		h.circle.attrs({ cx: "19", cy: "12", r: "1.7" })
	);

export const searchIcon = <M>(h: Html.H<M>, size = 18) =>
	stroked(h, size, "1.7").children(
		h.circle.attrs({ cx: "11", cy: "11", r: "7" }),
		h.path.attr("d", "m20 20-3.5-3.5")
	);

export const closeIcon = <M>(h: Html.H<M>, size = 18) =>
	stroked(h, size, "1.8").children(
		h.path.attr("d", "M18 6 6 18"),
		h.path.attr("d", "m6 6 12 12")
	);

export const gridIcon = <M>(h: Html.H<M>, size = 18) =>
	stroked(h, size, "1.7").children(
		h.rect.attrs({ x: "3", y: "3", width: "7", height: "7", rx: "1" }),
		h.rect.attrs({ x: "14", y: "3", width: "7", height: "7", rx: "1" }),
		h.rect.attrs({ x: "3", y: "14", width: "7", height: "7", rx: "1" }),
		h.rect.attrs({ x: "14", y: "14", width: "7", height: "7", rx: "1" })
	);

export const listIcon = <M>(h: Html.H<M>, size = 18) =>
	stroked(h, size, "1.7").children(
		h.line.attrs({ x1: "8", x2: "21", y1: "6", y2: "6" }),
		h.line.attrs({ x1: "8", x2: "21", y1: "12", y2: "12" }),
		h.line.attrs({ x1: "8", x2: "21", y1: "18", y2: "18" }),
		h.line.attrs({ x1: "3", x2: "3.01", y1: "6", y2: "6" }),
		h.line.attrs({ x1: "3", x2: "3.01", y1: "12", y2: "12" }),
		h.line.attrs({ x1: "3", x2: "3.01", y1: "18", y2: "18" })
	);

export const playIcon = <M>(h: Html.H<M>, size = 20) =>
	filled(h, size).children(
		h.path.attr(
			"d",
			"M7 5.2v13.6c0 .8.85 1.3 1.54.9l10.8-6.8a1.05 1.05 0 0 0 0-1.8L8.54 4.3A1.05 1.05 0 0 0 7 5.2Z"
		)
	);

export const pauseIcon = <M>(h: Html.H<M>, size = 20) =>
	filled(h, size).children(
		h.rect.attrs({ x: "6", y: "4.5", width: "4.2", height: "15", rx: "1.2" }),
		h.rect.attrs({ x: "13.8", y: "4.5", width: "4.2", height: "15", rx: "1.2" })
	);

export const skipBackIcon = <M>(h: Html.H<M>, size = 22) =>
	stroked(h, size, "1.65").children(
		h.path.attr("d", "M3 12a9 9 0 1 0 3-6.7L3 8"),
		h.path.attr("d", "M3 3v5h5"),
		h.svgText
			.attrs({
				x: "12",
				y: "15.2",
				"text-anchor": "middle",
				fill: "currentColor",
				stroke: "none",
				"font-size": "7.5",
				"font-weight": "700",
				"font-family": "system-ui,sans-serif",
			})
			.children("15")
	);

export const skipAheadIcon = <M>(h: Html.H<M>, size = 22) =>
	stroked(h, size, "1.65").children(
		h.path.attr("d", "M21 12a9 9 0 1 1-3-6.7L21 8"),
		h.path.attr("d", "M21 3v5h-5"),
		h.svgText
			.attrs({
				x: "12",
				y: "15.2",
				"text-anchor": "middle",
				fill: "currentColor",
				stroke: "none",
				"font-size": "7.5",
				"font-weight": "700",
				"font-family": "system-ui,sans-serif",
			})
			.children("30")
	);

export const prevChapIcon = <M>(h: Html.H<M>, size = 20) =>
	filled(h, size).children(
		h.rect.attrs({ x: "5", y: "5", width: "2.2", height: "14", rx: "1" }),
		h.path.attr(
			"d",
			"M18.5 5.8v12.4a.8.8 0 0 1-1.24.67l-8.8-6.2a.8.8 0 0 1 0-1.34l8.8-6.2a.8.8 0 0 1 1.24.67Z"
		)
	);

export const nextChapIcon = <M>(h: Html.H<M>, size = 20) =>
	filled(h, size).children(
		h.rect.attrs({ x: "16.8", y: "5", width: "2.2", height: "14", rx: "1" }),
		h.path.attr(
			"d",
			"M5.5 5.8v12.4a.8.8 0 0 0 1.24.67l8.8-6.2a.8.8 0 0 0 0-1.34l-8.8-6.2a.8.8 0 0 0-1.24.67Z"
		)
	);

export const chevUpIcon = <M>(h: Html.H<M>, size = 18) =>
	stroked(h, size, "1.8").children(h.path.attr("d", "m18 15-6-6-6 6"));

export const chevRightIcon = <M>(h: Html.H<M>, size = 18) =>
	stroked(h, size, "1.8").children(h.path.attr("d", "m9 18 6-6-6-6"));

export const moonIcon = <M>(h: Html.H<M>, size = 18) =>
	stroked(h, size, "1.7").children(
		h.path.attr("d", "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z")
	);

export const sunIcon = <M>(h: Html.H<M>, size = 18) =>
	stroked(h, size, "1.7").children(
		h.circle.attrs({ cx: "12", cy: "12", r: "4" }),
		h.path.attr(
			"d",
			"M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
		)
	);

export const keptIcon = <M>(h: Html.H<M>, size = 14) =>
	stroked(h, size, "2.1").children(h.path.attr("d", "M20 6 9 17l-5-5"));

export const downloadIcon = <M>(h: Html.H<M>, size = 18) =>
	stroked(h, size, "1.7").children(
		h.path.attr("d", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"),
		h.polyline.attr("points", "7 10 12 15 17 10"),
		h.line.attrs({ x1: "12", x2: "12", y1: "15", y2: "3" })
	);

export const audioIcon = <M>(h: Html.H<M>, size = 14) =>
	stroked(h, size, "1.8").children(
		h.path.attr(
			"d",
			"M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"
		)
	);

export const syncedIcon = <M>(h: Html.H<M>, size = 14) =>
	stroked(h, size, "1.8").children(
		h.path.attr("d", "M4 12v-1a8 8 0 0 1 16 0v1"),
		h.path.attr(
			"d",
			"M4 12h2a1.5 1.5 0 0 1 1.5 1.5v3A1.5 1.5 0 0 1 6 18H5a1.5 1.5 0 0 1-1.5-1.5V12Z"
		),
		h.path.attr(
			"d",
			"M18 12h2v4.5A1.5 1.5 0 0 1 18.5 18h-1A1.5 1.5 0 0 1 16 16.5v-3A1.5 1.5 0 0 1 17.5 12Z"
		),
		h.line.attrs({ x1: "10", x2: "14", y1: "14", y2: "14" }),
		h.line.attrs({ x1: "10", x2: "14", y1: "17", y2: "17" })
	);

export const pagesIcon = <M>(h: Html.H<M>, size = 14) =>
	stroked(h, size, "1.8").children(
		h.path.attr(
			"d",
			"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
		),
		h.polyline.attr("points", "14 2 14 8 20 8")
	);

export const textIcon = <M>(h: Html.H<M>, size = 14) =>
	stroked(h, size, "1.8").children(
		h.path.attr("d", "M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"),
		h.path.attr("d", "M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z")
	);

export const alertIcon = <M>(h: Html.H<M>, size = 14) =>
	stroked(h, size, "2").children(
		h.circle.attrs({ cx: "12", cy: "12", r: "9" }),
		h.line.attrs({ x1: "12", x2: "12", y1: "8", y2: "12" }),
		h.line.attrs({ x1: "12", x2: "12.01", y1: "16", y2: "16" })
	);

export const returnBackIcon = <M>(h: Html.H<M>, size = 16) =>
	stroked(h, size, "1.8").children(
		h.polyline.attr("points", "9 14 4 9 9 4"),
		h.path.attr("d", "M20 20v-7a4 4 0 0 0-4-4H4")
	);

export const arrowDownIcon = <M>(h: Html.H<M>, size = 16) =>
	stroked(h, size, "1.8").children(
		h.line.attrs({ x1: "12", x2: "12", y1: "5", y2: "19" }),
		h.polyline.attr("points", "19 12 12 19 5 12")
	);

export const externalIcon = <M>(h: Html.H<M>, size = 13) =>
	stroked(h, size, "1.8").children(
		h.path.attr(
			"d",
			"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"
		),
		h.polyline.attr("points", "15 3 21 3 21 9"),
		h.line.attrs({ x1: "10", x2: "21", y1: "14", y2: "3" })
	);

export const userIcon = <M>(h: Html.H<M>, size = 20) =>
	stroked(h, size, "1.7").children(
		h.circle.attrs({ cx: "12", cy: "8", r: "4" }),
		h.path.attr("d", "M4 21a8 8 0 0 1 16 0")
	);
