const CAROUSEL_CLASS = ".carousel"
const CAROUSEL_CLASS_ELEMENT = ".carousel-element"

const DEFAULTS = {
	speed: 200, // px per second
	stopWhenCursor: false
}

class Carousel {
	constructor(container, props = {}) {
		this.props = {...DEFAULTS, ...props}
		this.container = container
		this.track = null
		this.items = []
		this.position = 0 // текущая трансляция в px (отрицательное значение двигает влево)
		this.lastTime = null
		this.raf = null
		this.isPaused = false
		this.isDragging = false
		this.pointerStartX = 0
		this.dragStartPos = 0
		this.widthSingleSet = 0
		this.onResize = this.recalculate.bind(this)
		// привязки
		this.animate = this.animate.bind(this)
		this.onPointerMove = this.onPointerMove.bind(this)
		this.onPointerDown = this.onPointerDown.bind(this)
		this.onPointerUp = this.onPointerUp.bind(this)
		this.onMouseEnter = this.onMouseEnter.bind(this)
		this.onMouseLeave = this.onMouseLeave.bind(this)
	}

	initDOM(){
		// Получаем исходные элементы
		const originals = Array.from(this.container.querySelectorAll(CAROUSEL_CLASS_ELEMENT));
		if(originals.length === 0) return;

		// Сохраним оригиналы (чтобы можно было клонировать)
		this.originals = originals;

		// Создадим трек и перенесём в него элементы
		this.track = document.createElement('div');
		this.track.className = 'carousel-track';
		this.track.style.transition = 'transform 0s linear';
		this.track.style.display = 'flex';
		this.track.style.flexWrap = 'nowrap';

		// Очистим контейнер и вставим трек
		this.container.innerHTML = '';
		this.container.appendChild(this.track);

		// Поместим одну копию оригиналов в трек, посчитаем ширину
		originals.forEach(node => {
			this.track.appendChild(node.cloneNode(true));
		});

		// Ждём отрисовки, затем проверим ширины и при необходимости дополним набор
		requestAnimationFrame(() => {
			this.ensureFilledSet()
			this.duplicateSetForLoop()
			this.attachEvents()
			this.start()
		})
	}

	// Удостовериться, что один "набор" (single set) занимает хотя бы ширину контейнера
	ensureFilledSet(){
		// вычислим текущий single set (первую последовательность детей до тех пор, пока не встретится повтор)
		let nodes = Array.from(this.track.children);
		// измеряем суммарную ширину текущего первого набора (пока это ровно количество оригиналов)
		const computeWidth = (elList) => elList.reduce((sum, n) => sum + (n.getBoundingClientRect().width || 0) + this.gap(n), 0)

		// начальный singleNodeList — первые N элементов (равно количеству оригиналов)
		let singleNodeList = nodes.slice(0, this.originals.length);
		this.widthSingleSet = computeWidth(singleNodeList);

		// Пока недостаточно, клонируем оригиналы и добавляем в track (удлиняем первый набор)
		let idx = 0;
		// Предел защитный на случай чего — не клонируем бесконечно
		const maxLoops = 20;
		let loops = 0;
		while (this.widthSingleSet < this.container.clientWidth && loops < maxLoops) {
			// клонируем оригиналы и поместим в конец текущего первого набора
			this.originals.forEach(node => {
				const clone = node.cloneNode(true);
				this.track.appendChild(clone);
			});
			// обновляем списки и измерение
			nodes = Array.from(this.track.children);
			singleNodeList = nodes.slice(0, singleNodeList.length + this.originals.length);
			this.widthSingleSet = computeWidth(singleNodeList);
			loops++;
		}
		// сохранение count элементов в одном наборе
		this.singleSetCount = singleNodeList.length;
	}

	// Добавить вторую копию полного набора, чтобы получить две последовательные идентичные части для бесшовного лупа
	duplicateSetForLoop(){
		const nodes = Array.from(this.track.children);
		// берем первую singleSetCount элементов как "single set"
		const firstSet = nodes.slice(0, this.singleSetCount);
		firstSet.forEach(n => {
			this.track.appendChild(n.cloneNode(true));
		});
		// пересчитаем widthSingleSet точно (сумма первых singleSetCount)
		this.widthSingleSet = firstSet.reduce((sum, n) => sum + n.getBoundingClientRect().width + this.gap(n), 0);
		// сохраним элементы
		this.items = Array.from(this.track.children);
	}

	// маленькая хелпер-функция, чтобы учитывать gap (если задан через CSS gap на треке)
	gap(node){
		// Для простоты возвращаем 0 — если надо, можно вычислять из стиля track gap.
		// Мы используем CSS gap в .carousel-track — оно не входит в boundingClientRect of children, но JS вычисление gap сложнее.
		// Оставим 0; в большинстве реализаций gap==0 либо можно явно задать отступы в margin у .carousel-element.
		return 0;
	}

	attachEvents(){
		// Pointer events (drag)
		this.track.addEventListener('pointerdown', this.onPointerDown, {passive: true});
		window.addEventListener('pointermove', this.onPointerMove, {passive: false});
		window.addEventListener('pointerup', this.onPointerUp, {passive: true});
		window.addEventListener('pointercancel', this.onPointerUp, {passive: true});

		// Hover stop
		if (this.props.stopWhenCursor) {
			this.container.addEventListener('mouseenter', this.onMouseEnter);
			this.container.addEventListener('mouseleave', this.onMouseLeave);
		}

		// Resize
		window.addEventListener('resize', this.onResize);
	}

	onMouseEnter(){
		this.isPaused = true;
	}

	onMouseLeave(){
		this.isPaused = false;
		// чтобы не дергало, обновим lastTime
		this.lastTime = performance.now();
	}

	onPointerDown(e){
		// захват указателя
		try { e.target.setPointerCapture(e.pointerId); } catch (err) {}
		this.isDragging = true;
		this.pointerStartX = e.clientX;
		this.dragStartPos = this.position;
		this.isPaused = true; // при drag останавливаем автопрокрутку
	}

	onPointerMove(e){
		if (!this.isDragging) return;
		// предотвратить скролл страницы, если пользователь тянет с touch
		e.preventDefault();
		const dx = e.clientX - this.pointerStartX;
		this.position = this.dragStartPos + dx;
		// нормализуем в пределах [-widthSingleSet, 0)
		this.normalizePosition();
		this.render();
	}

	onPointerUp(e){
		if (!this.isDragging) return;
		this.isDragging = false;
		// отпускаем указатель
		try { e.target.releasePointerCapture(e.pointerId); } catch (err) {}
		this.isPaused = false;
		// синхронизируем lastTime, чтобы продолжение анимации шло плавно
		this.lastTime = performance.now();
	}

	// Нормализует this.position, чтобы не уходила далеко в минус и обеспечить бесшовность
	normalizePosition(){
		if (!this.widthSingleSet) return;
		// приведём position в диапазон [-widthSingleSet, 0)
		// используем математический модуль, аккуратно с отрицательными числами
		const w = this.widthSingleSet;
		// позиция может быть любая; привести в корректный диапазон
		if (this.position <= -w) {
			// добавляем кратное w
			const times = Math.floor((-this.position) / w);
			this.position += times * w;
		}
		if (this.position > 0) {
			const times = Math.floor(this.position / w) + 1;
			this.position -= times * w;
		}
	}

	render(){
		this.track.style.transform = `translateX(${this.position}px)`;
	}

	start(){
		if (this.raf) cancelAnimationFrame(this.raf);
		this.lastTime = performance.now();
		this.raf = requestAnimationFrame(this.animate);
	}

	stop(){
		if (this.raf) cancelAnimationFrame(this.raf);
		this.raf = null;
	}

	animate(now){
		if (!this.lastTime) this.lastTime = now;
		const dt = (now - this.lastTime) / 1000; // секунды
		this.lastTime = now;

		if (!this.isPaused && !this.isDragging) {
			// смещение влево (отрицательное)
			this.position -= this.props.speed * dt;
			this.normalizePosition();
			this.render();
		}
		this.raf = requestAnimationFrame(this.animate);
	}

	recalculate(){
		// при ресайзе пересоздаём трек, проще — пересоздаём все
		// сохраним текущее направление/позицию
		const savedPos = this.position;
		// удалим события и перезапустим
		this.stop();
		// очистим трек
		this.track.remove();
		// инициализация заново: вставляем оригинальные элементы
		this.container.innerHTML = '';
		this.originals.forEach(node => this.container.appendChild(node.cloneNode(true)));
		this.track = null;
		// снова init
		this.initDOM();
		// восстановим позицию если возможно
		this.position = savedPos;
	}

	destroy(){
		this.stop();
		window.removeEventListener('resize', this.onResize);
		// удалить события и вернуть контейнер к исходному состоянию (по желанию)
	}
}

document.addEventListener('DOMContentLoaded', () => {
	document.querySelectorAll('.carousel').forEach(el => {
		const c = new Carousel(el, { speed: 200, stopWhenCursor: false });
		c.initDOM();
	});
});