<template>
    <div class="circle-progress">
        <span class="percentage">
            {{ toPercentage }}
            <sup>%</sup>
        </span>
        <!-- The ring vue3-circle-progress drew (60px, 5px stroke, round caps,
             filling clockwise from 12 o'clock), as plain SVG. That package is
             CommonJS and requires the full `vue` build, which put Vue's runtime
             template compiler (~100 KB) in front of every /app load. -->
        <div style="position: relative; width: 60px; height: 60px;">
            <svg viewBox="30 30 60 60" xmlns="http://www.w3.org/2000/svg" style="transform: rotate(-90deg); overflow: visible;">
                <circle cx="60" cy="60" :r="RADIUS" fill="none" stroke="rgba(0,0,0,0.3)" stroke-width="5" />
                <circle
                    cx="60" cy="60" :r="RADIUS"
                    fill="none"
                    :stroke="circleColor"
                    stroke-width="5"
                    stroke-linecap="round"
                    :stroke-dasharray="CIRCUMFERENCE"
                    :stroke-dashoffset="offset"
                    style="transition: stroke-dashoffset 400ms;"
                />
            </svg>
        </div>
    </div>
</template>

<script>
const RADIUS = 27.5
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

export default {
    name: 'CirclePercentage',

    props:{
        percentage: {
            type: Number,
            default: 0
        }
    },

    data() {
        // Starts empty and fills on mount, like the package's entry animation.
        return { RADIUS, CIRCUMFERENCE, mounted: false }
    },

    mounted() {
        requestAnimationFrame(() => { this.mounted = true })
    },

    computed: {
         toPercentage() {
            if (this.percentage) {
                return Math.round(this.percentage * 10)
            } else {
                return 0
            }
        },

        offset() {
            const shown = this.mounted ? Math.min(Math.max(this.toPercentage, 0), 100) : 0
            return CIRCUMFERENCE * (1 - shown / 100)
        },

        circleColor() {
            const percentage = this.toPercentage;
            if (percentage < 50) {
                return '#FF6B6B'; // Light red
            } else if (percentage < 60) {
                return '#FFE66D'; // Light yellow
            } else if (percentage < 70) {
                return '#4ECDC4'; // Light orange
            } else {
                return '#48BB78'; // Light green
            }
        },
    }
}
</script>
