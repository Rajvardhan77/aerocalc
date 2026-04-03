const FUEL_DATABASE = {
    'kerosene': { type: 'liquid', lhv: 43.0e6, density: 800, stoichiometric_afr: 14.7, description: 'Jet-A / Jet-A1' },
    'rp1': { type: 'liquid', lhv: 42.9e6, density: 810, stoichiometric_afr: 14.5, description: 'RP-1 Rocket Propellant' },
    'jp8': { type: 'liquid', lhv: 43.2e6, density: 806, stoichiometric_afr: 14.8, description: 'JP-8 Military Jet Fuel' },
    'diesel': { type: 'liquid', lhv: 42.5e6, density: 850, stoichiometric_afr: 14.5, description: 'Diesel Fuel' },
    'hydrogen': { type: 'gaseous', lhv: 120.0e6, density: 0.0899, stoichiometric_afr: 34.3, description: 'Hydrogen Gas (H₂)' },
    'methane': { type: 'gaseous', lhv: 50.0e6, density: 0.717, stoichiometric_afr: 17.2, description: 'Methane (CH₄)' },
    'propane': { type: 'gaseous', lhv: 46.3e6, density: 2.01, stoichiometric_afr: 15.7, description: 'Propane (C₃H₈)' },
    'natural_gas': { type: 'gaseous', lhv: 48.0e6, density: 0.8, stoichiometric_afr: 16.5, description: 'Natural Gas' }
};

window.setMobileView = function(view) {
    const dash = document.getElementById('mainDashboard');
    if (!dash) return;
    dash.className = 'dashboard-wrapper view-' + view;
    
    // update buttons visually
    const btns = document.querySelectorAll('.mobile-tab-btn');
    if(btns.length >= 2) {
        btns[0].classList.toggle('active', view === 'inputs');
        btns[1].classList.toggle('active', view === 'results');
    }
    
    // dispatch resize when showing results to avoid Canvas freezing on 0x0
    if (view === 'results') {
        setTimeout(() => window.dispatchEvent(new Event('resize')), 50);
    }
};

const CP_AIR = 1005;
const R_AIR = 287;
const GAMMA_AIR = 1.4;

let tempChartInstance = null;
let massChartInstance = null;
let airChartInstance = null;
let lineChartInstance = null;

// --- Computation Functions --- //
function calculateThermodynamics(m_air, T_in, T_out, eta_comb, fuel_lhv, fuel_name) {
    const delta_T = T_out - T_in;
    const Q_required = m_air * CP_AIR * delta_T; // W
    const m_fuel = Q_required / (eta_comb * fuel_lhv);
    const afr = m_air / m_fuel;
    const afr_stoich = FUEL_DATABASE[fuel_name].stoichiometric_afr;
    const equivalence_ratio = afr_stoich / afr;
    const T_exit_actual = T_in + (Q_required / (m_air * CP_AIR));

    return { Q_required, m_fuel, afr, afr_stoich, equivalence_ratio, T_exit_actual, delta_T };
}

function calculateFlowAnalysis(m_air, rho_air, D_inlet) {
    const A_inlet = Math.PI * Math.pow(D_inlet, 2) / 4;
    const V_air = m_air / (rho_air * A_inlet);
    const V_limit = 40;
    const needs_diffuser = V_air > V_limit;
    const mu_air = 1.81e-5;
    const Re = (rho_air * V_air * D_inlet) / mu_air;
    
    let D_diffuser = null, area_ratio = null;
    if (needs_diffuser) {
        area_ratio = V_air / V_limit;
        D_diffuser = D_inlet * Math.sqrt(area_ratio);
    }

    return { A_inlet, V_air, Re, needs_diffuser, V_limit, D_diffuser, area_ratio };
}

function calculateInjectorDesign(m_fuel, rho_fuel, Cd, d_nozzle_mm, fuel_type) {
    const d_nozzle = d_nozzle_mm / 1000;
    const A_nozzle = Math.PI * Math.pow(d_nozzle, 2) / 4;
    const delta_P = Math.pow(m_fuel / (Cd * A_nozzle), 2) / (2 * rho_fuel);
    const delta_P_bar = delta_P / 1e5;
    const V_injection = m_fuel / (rho_fuel * A_nozzle);
    
    let We = null, spray_regime = "N/A", spray_quality = "N/A";
    if (fuel_type === 'liquid') {
        const sigma = 0.025;
        const rho_air_ambient = 1.2;
        We = (rho_air_ambient * Math.pow(V_injection, 2) * d_nozzle) / sigma;
        if (We < 12) { spray_regime = "DRIPPING (Poor atomization)"; spray_quality = "UNACCEPTABLE"; }
        else if (We < 40) { spray_regime = "VARICOSE (Coarse droplets)"; spray_quality = "POOR"; }
        else if (We < 100) { spray_regime = "SINUOUS (Medium droplets)"; spray_quality = "ACCEPTABLE"; }
        else { spray_regime = "ATOMIZATION (Fine spray)"; spray_quality = "GOOD"; }
    }
    
    let pressure_status = "";
    if (delta_P_bar < 1) pressure_status = "LOW";
    else if (delta_P_bar < 10) pressure_status = "MODERATE";
    else if (delta_P_bar < 50) pressure_status = "HIGH";
    else pressure_status = "VERY HIGH";

    return { delta_P, delta_P_bar, V_injection, A_nozzle, We, spray_regime, spray_quality, pressure_status };
}

function calculateExperimentalOrifice(P_tank_bar, V_tank_liters, t_discharge, T_tank=293, Cd=0.7) {
    const P_tank = P_tank_bar * 1e5;
    const V_tank = V_tank_liters / 1000;
    const m_air_initial = (P_tank * V_tank) / (R_AIR * T_tank);
    const P_final = 1e5;
    const m_air_final = (P_final * V_tank) / (R_AIR * T_tank);
    const m_discharged = m_air_initial - m_air_final;
    const m_avg = m_discharged / t_discharge;
    
    const P_avg = (P_tank + P_final) / 2;
    const delta_P_avg = P_avg - P_final;
    const rho_avg = P_avg / (R_AIR * T_tank);
    
    const A_orifice = m_avg / (Cd * Math.sqrt(2 * rho_avg * delta_P_avg));
    const d_orifice_mm = Math.sqrt(4 * A_orifice / Math.PI) * 1000;
    
    const V_orifice = m_avg / (rho_avg * A_orifice);
    const a_sound = Math.sqrt(GAMMA_AIR * R_AIR * T_tank);
    const mach = V_orifice / a_sound;
    
    return { m_air_initial, m_discharged, m_avg, A_orifice, d_orifice_mm, V_orifice, mach, P_avg, delta_P_avg, rho_avg };
}

function calculateCombustionDesign(m_air, m_fuel, afr, afr_stoich) {
    const primary_zone_fraction = 0.25;
    const m_air_primary = m_air * primary_zone_fraction;
    const m_air_secondary = m_air * (1 - primary_zone_fraction);
    const afr_primary = m_air_primary / m_fuel;
    const phi_primary = afr_stoich / afr_primary;
    const phi_lean_limit = 0.5;
    const phi_rich_limit = 2.0;
    const combustion_feasible = (phi_primary >= phi_lean_limit && phi_primary <= phi_rich_limit);
    
    return { m_air_primary, m_air_secondary, afr_primary, phi_primary, combustion_feasible, primary_zone_fraction };
}


// --- DOM Interactions & History --- //

document.addEventListener('DOMContentLoaded', () => {
    const runBtn = document.getElementById('run-btn');
    const resetBtn = document.getElementById('reset-btn');
    const clearHisBtn = document.getElementById('clear-history-btn');
    const tabs = document.querySelectorAll('.tab-btn');
    const contents = document.querySelectorAll('.tab-content');

    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            contents.forEach(c => {
                c.classList.remove('active');
                c.style.display = 'none'; 
            });
            
            tab.classList.add('active');
            const target = document.getElementById(tab.dataset.target);
            target.classList.add('active');
            target.style.display = 'flex';
        });
    });

    resetBtn.addEventListener('click', () => {
        document.getElementById('fuel_name').value = 'kerosene';
        document.getElementById('m_air').value = '0.5';
        document.getElementById('eta_comb').value = '0.98';
        document.getElementById('T_in').value = '650';
        document.getElementById('T_out').value = '1400';
        document.getElementById('D_inlet').value = '0.12';
        document.getElementById('rho_air').value = '1.8';
        document.getElementById('Cd').value = '0.75';
        document.getElementById('d_nozzle_mm').value = '1.2';
        document.getElementById('P_tank_bar').value = '15';
        document.getElementById('V_tank_liters').value = '100';
        document.getElementById('t_discharge').value = '60';
        runSimulation(true);
    });

    clearHisBtn.addEventListener('click', () => {
        localStorage.removeItem('aerocalc_history');
        renderHistory();
    });

    runBtn.addEventListener('click', () => runSimulation(true));
    
    renderHistory();
    runSimulation(false); // run initially but no history save
});

function saveToHistory(inputs) {
    let history = JSON.parse(localStorage.getItem('aerocalc_history') || '[]');
    const timestamp = new Date().toLocaleTimeString();
    history.unshift({ timestamp, inputs });
    if(history.length > 8) history.pop();
    localStorage.setItem('aerocalc_history', JSON.stringify(history));
    renderHistory();
}

function loadHistoryItem(index) {
    const history = JSON.parse(localStorage.getItem('aerocalc_history') || '[]');
    const item = history[index];
    if(!item) return;
    
    document.getElementById('fuel_name').value = item.inputs.fuel_name;
    document.getElementById('m_air').value = item.inputs.m_air;
    document.getElementById('eta_comb').value = item.inputs.eta_comb;
    document.getElementById('T_in').value = item.inputs.T_in;
    document.getElementById('T_out').value = item.inputs.T_out;
    document.getElementById('D_inlet').value = item.inputs.D_inlet;
    document.getElementById('rho_air').value = item.inputs.rho_air;
    document.getElementById('Cd').value = item.inputs.Cd;
    document.getElementById('d_nozzle_mm').value = item.inputs.d_nozzle_mm;
    document.getElementById('P_tank_bar').value = item.inputs.P_tank_bar;
    document.getElementById('V_tank_liters').value = item.inputs.V_tank_liters;
    document.getElementById('t_discharge').value = item.inputs.t_discharge;

    runSimulation(false);
}

function renderHistory() {
    const list = document.getElementById('history-list');
    const emptyMsg = document.getElementById('history-empty');
    const history = JSON.parse(localStorage.getItem('aerocalc_history') || '[]');
    
    list.innerHTML = '';
    if(history.length === 0) {
        emptyMsg.style.display = 'block';
    } else {
        emptyMsg.style.display = 'none';
        history.forEach((hist, i) => {
            const li = document.createElement('li');
            li.className = 'history-item';
            li.innerHTML = `
                <span class="history-time">${hist.timestamp}</span>
                <div class="history-details">
                    <span style="color:var(--text-strong)">${hist.inputs.fuel_name.toUpperCase()}</span>
                    <span style="color:var(--primary)">${hist.inputs.m_air} kg/s</span>
                </div>
            `;
            li.addEventListener('click', () => loadHistoryItem(i));
            list.appendChild(li);
        });
    }
}

function runSimulation(saveHistoryFlag = true) {
    // 1. Gather Inputs
    const inputs = {
        fuel_name: document.getElementById('fuel_name').value,
        m_air: parseFloat(document.getElementById('m_air').value),
        eta_comb: parseFloat(document.getElementById('eta_comb').value),
        T_in: parseFloat(document.getElementById('T_in').value),
        T_out: parseFloat(document.getElementById('T_out').value),
        D_inlet: parseFloat(document.getElementById('D_inlet').value),
        rho_air: parseFloat(document.getElementById('rho_air').value),
        Cd: parseFloat(document.getElementById('Cd').value),
        d_nozzle_mm: parseFloat(document.getElementById('d_nozzle_mm').value),
        P_tank_bar: parseFloat(document.getElementById('P_tank_bar').value),
        V_tank_liters: parseFloat(document.getElementById('V_tank_liters').value),
        t_discharge: parseFloat(document.getElementById('t_discharge').value)
    };

    if(saveHistoryFlag) saveToHistory(inputs);

    // 2. Compute
    const fuel_data = FUEL_DATABASE[inputs.fuel_name];
    const thermo = calculateThermodynamics(inputs.m_air, inputs.T_in, inputs.T_out, inputs.eta_comb, fuel_data.lhv, inputs.fuel_name);
    const flow = calculateFlowAnalysis(inputs.m_air, inputs.rho_air, inputs.D_inlet);
    const injector = calculateInjectorDesign(thermo.m_fuel, fuel_data.density, inputs.Cd, inputs.d_nozzle_mm, fuel_data.type);
    const orifice = calculateExperimentalOrifice(inputs.P_tank_bar, inputs.V_tank_liters, inputs.t_discharge);
    const comb = calculateCombustionDesign(inputs.m_air, thermo.m_fuel, thermo.afr, fuel_data.stoichiometric_afr);

    // render
    renderSummary(thermo, flow, injector, orifice, comb, fuel_data);
    renderDetailed(thermo, flow, injector, orifice, comb, fuel_data);
    renderCharts(thermo, comb, inputs.m_air, inputs.T_in, inputs.T_out);
    
    if (saveHistoryFlag && window.innerWidth <= 1200) {
        setMobileView('results');
    }
}

function renderSummary(thermo, flow, injector, orifice, comb, fuel_data) {
    const grid = document.getElementById('kpi-grid');
    grid.innerHTML = ''; // clear

    // Fuel Flow (g/s)
    grid.innerHTML += createKPICard('Fuel Flow Rate', (thermo.m_fuel * 1000).toFixed(2), 'g/s', 'info');
    
    // Equivalence Ratio
    let eqStatus = 'warning';
    if (thermo.equivalence_ratio >= 0.8 && thermo.equivalence_ratio <= 1.2) eqStatus = 'success';
    grid.innerHTML += createKPICard('Equivalence Ratio (Φ)', thermo.equivalence_ratio.toFixed(3), '', eqStatus);

    // Air Velocity
    const velStatus = flow.needs_diffuser ? 'danger' : 'success';
    grid.innerHTML += createKPICard('Inlet Velocity', flow.V_air.toFixed(1), 'm/s', velStatus);

    // Injection Pressue
    let pStatus = 'info';
    if (injector.pressure_status === "VERY HIGH") pStatus = 'danger';
    else if (injector.pressure_status === "HIGH") pStatus = 'warning';
    grid.innerHTML += createKPICard('Required ΔP', injector.delta_P_bar.toFixed(2), 'bar', pStatus);
    
    // Combustion Feasibility
    const combFeasible = comb.combustion_feasible;
    grid.innerHTML += createKPICard('Primary Zone Φ', comb.phi_primary.toFixed(2), '', combFeasible ? 'success' : 'danger');

    // Orifice Diameter
    let objStatus = 'success';
    if(orifice.d_orifice_mm < 1) objStatus = 'danger';
    else if(orifice.d_orifice_mm > 20) objStatus = 'warning';
    grid.innerHTML += createKPICard('Expt. Orifice Dia', orifice.d_orifice_mm.toFixed(2), 'mm', objStatus);


    // Update Overall Status Badges
    const overall = document.getElementById('overall-status');
    let html = `<h3><i class="fa-solid fa-clipboard-check"></i> Expert Diagnostic</h3><div class="badges-container">`;
    
    // Fuel Mixture
    if (thermo.equivalence_ratio < 0.8) html += `<span class="badge warning"><i class="fa-solid fa-triangle-exclamation"></i> Lean Mixture</span>`;
    else if (thermo.equivalence_ratio <= 1.2) html += `<span class="badge success"><i class="fa-solid fa-check-circle"></i> Near-Stoichiometric</span>`;
    else html += `<span class="badge danger"><i class="fa-solid fa-triangle-exclamation"></i> Rich Mixture - Soot risk</span>`;
    
    // Diffuser
    if (flow.needs_diffuser) html += `<span class="badge danger"><i class="fa-solid fa-wind"></i> Diffuser Required (>40 m/s)</span>`;
    else html += `<span class="badge success"><i class="fa-solid fa-check-circle"></i> Velocity Acceptable</span>`;
    
    // Injector
    if (injector.spray_quality === "GOOD" || injector.spray_quality === "N/A") html += `<span class="badge success"><i class="fa-solid fa-droplet"></i> Atomization Good</span>`;
    else html += `<span class="badge warning"><i class="fa-solid fa-droplet-slash"></i> Bad atomization</span>`;

    // Combustion
    if (comb.combustion_feasible) html += `<span class="badge success"><i class="fa-solid fa-fire"></i> Primary Zone Ignitable</span>`;
    else html += `<span class="badge danger"><i class="fa-solid fa-fire-extinguisher"></i> Flame may not sustain</span>`;

    if(orifice.mach >= 1.0) html += `<span class="badge danger"><i class="fa-solid fa-gauge-high"></i> Blowdown Choked Flow</span>`;

    html += `</div>`;
    
    let interpretationText = `<p style="color: var(--text-muted); font-size: 0.95rem;">`;
    if(!comb.combustion_feasible) {
        interpretationText += `<strong>Critical flaw:</strong> Primary zone combustion is not feasible. Adjust primary zone fraction or overall AFR. `;
    }
    if(flow.needs_diffuser) {
        interpretationText += `<strong>Recommendation:</strong> A diffuser of diameter ${flow.D_diffuser?.toFixed(3)}m is recommended to slow inlet flow. `;
    }
    if(injector.pressure_status === "VERY HIGH") {
        interpretationText += `<strong>Fuel Line:</strong> Pressure exceeds standards. Redesign nozzle manifold.`;
    }
    if(Object.keys(interpretationText).length > 60) {
        interpretationText += `</p>`;
        html += interpretationText;
    } else {
         html += `<p style="color: var(--text-muted); font-size: 0.95rem;">All systems operational. Design parameters fall within acceptable aerospace bounds.</p>`;
    }
    overall.innerHTML = html;
}

function createKPICard(label, value, unit, status) {
    return `
    <div class="kpi-card" data-status="${status}">
        <span class="kpi-label">${label}</span>
        <span class="kpi-value">${value} <span class="kpi-unit">${unit}</span></span>
    </div>
    `;
}

let chartsInitialized = false;

function initCharts(thermo, comb, m_air, T_in, T_out) {
    Chart.defaults.color = "#94a3b8"; 
    Chart.defaults.font.family = "'Inter', sans-serif";
    if (Chart.defaults.plugins && Chart.defaults.plugins.tooltip) {
        Chart.defaults.plugins.tooltip.backgroundColor = '#131a28';
        Chart.defaults.plugins.tooltip.borderColor = '#2e3c54';
        Chart.defaults.plugins.tooltip.borderWidth = 1;
    }

    // 1. Air / Fuel Mass Distribution
    const ctxMass = document.getElementById('massChart').getContext('2d');
    massChartInstance = new Chart(ctxMass, {
        type: 'pie',
        data: {
            labels: ['Total Air Flow', 'Total Fuel Flow'],
            datasets: [{
                data: [m_air, thermo.m_fuel],
                backgroundColor: ['#38bdf8', '#ef4444'],
                borderWidth: 0,
                hoverOffset: 4
            }]
        },
        options: { 
            responsive: true, 
            maintainAspectRatio: false,
            plugins: { 
                legend: { position: 'bottom' },
                title: { display: true, text: '', color: '#38bdf8', padding: {bottom: 10} }
            }
        }
    });

    // 2. Temp Profile
    const ctxTemp = document.getElementById('tempChart').getContext('2d');
    tempChartInstance = new Chart(ctxTemp, {
        type: 'bar',
        data: {
            labels: ['Inlet', 'Actual Exit', 'Target Exit'],
            datasets: [{
                label: 'Temperature (K)',
                data: [T_in, thermo.T_exit_actual, T_out],
                backgroundColor: ['#10b981', '#38bdf8', '#f59e0b'],
                borderRadius: 4
            }]
        },
        options: { 
            responsive: true, 
            maintainAspectRatio: false,
            plugins: { 
                legend: { display: false },
                title: { display: true, text: '', color: '#38bdf8', padding: {bottom: 10} }
            },
            scales: {
                y: { beginAtZero: true, grid: { color: 'rgba(46, 60, 84, 0.4)' } },
                x: { grid: { display: false } }
            }
        }
    });

    // 3. Air Zones
    const ctxAir = document.getElementById('airChart').getContext('2d');
    airChartInstance = new Chart(ctxAir, {
        type: 'doughnut',
        data: {
            labels: ['Primary Combustion Zone', 'Secondary/Dilution Zone'],
            datasets: [{
                data: [comb.m_air_primary, comb.m_air_secondary],
                backgroundColor: ['#f59e0b', '#8b5cf6'],
                borderWidth: 0,
                hoverOffset: 4
            }]
        },
        options: { 
            responsive: true, 
            maintainAspectRatio: false,
            plugins: { 
                legend: { position: 'bottom' },
                title: { display: true, text: '', color: '#38bdf8', padding: {bottom: 10} }
            } 
        }
    });

    // 4. Line Chart: Parametric Sweep
    const tempSteps = [T_out - 400, T_out - 200, T_out, T_out + 200, T_out + 400].filter(t => t > T_in);
    
    // Default initial data for line
    const ctxLine = document.getElementById('lineChart').getContext('2d');
    lineChartInstance = new Chart(ctxLine, {
        type: 'line',
        data: {
            labels: tempSteps.map(t => t + ' K'),
            datasets: [{
                label: 'Required Fuel Flow',
                data: [], // will be updated immediately below anyway
                borderColor: '#ef4444',
                backgroundColor: 'rgba(239, 68, 68, 0.1)',
                borderWidth: 3,
                pointBackgroundColor: '#ef4444',
                pointRadius: 5,
                fill: true,
                tension: 0.3
            }]
        },
        options: { 
            responsive: true, 
            maintainAspectRatio: false,
            plugins: { 
                legend: { display: false },
                tooltip: { callbacks: { label: (ctx) => Number(ctx.raw).toFixed(2) + ' g/s' } },
                title: { display: true, text: '', color: '#38bdf8', padding: {bottom: 10} }
            },
            scales: {
                y: { 
                    grid: { color: 'rgba(46, 60, 84, 0.4)' },
                    title: { display: true, text: 'Fuel Flow Required (g/s)', color: '#94a3b8', font: {family: "'Inter', sans-serif"} }
                },
                x: { 
                    grid: { color: 'rgba(46, 60, 84, 0.4)' },
                    title: { display: true, text: 'Target Exit Temperature (K)', color: '#94a3b8', font: {family: "'Inter', sans-serif"} }
                }
            }
        }
    });

    chartsInitialized = true;
}

function renderCharts(thermo, comb, m_air, T_in, T_out) {
    if (!chartsInitialized) {
        initCharts(thermo, comb, m_air, T_in, T_out);
    }
    
    // Safely update chart data without destroying context
    massChartInstance.options.plugins.title.text = `Total Mass Flux: ${(m_air + thermo.m_fuel).toFixed(3)} kg/s`;
    massChartInstance.data.datasets[0].data = [m_air, thermo.m_fuel];
    massChartInstance.update();

    tempChartInstance.options.plugins.title.text = `Combustor Delta T: ${(thermo.T_exit_actual - T_in).toFixed(1)} K`;
    tempChartInstance.data.datasets[0].data = [T_in, thermo.T_exit_actual, T_out];
    tempChartInstance.update();

    airChartInstance.options.plugins.title.text = `Total Air Split: ${m_air.toFixed(2)} kg/s`;
    airChartInstance.data.datasets[0].data = [comb.m_air_primary, comb.m_air_secondary];
    airChartInstance.update();

    // Parametric line chart update
    const tempSteps = [T_out - 400, T_out - 200, T_out, T_out + 200, T_out + 400].filter(t => t > T_in);
    const fuel_name = document.getElementById('fuel_name').value;
    const lhv = FUEL_DATABASE[fuel_name].lhv;
    const eta = parseFloat(document.getElementById('eta_comb').value);

    const fuelFlows = tempSteps.map(t => {
        const delta_T = t - T_in;
        const Q = m_air * CP_AIR * delta_T;
        return (Q / (eta * lhv)) * 1000; // in g/s
    });

    lineChartInstance.options.plugins.title.text = `At Constant Air Flow: ${m_air} kg/s`;
    lineChartInstance.data.labels = tempSteps.map(t => t + ' K');
    lineChartInstance.data.datasets[0].data = fuelFlows;
    lineChartInstance.update();
}

function renderDetailed(thermo, flow, injector, orifice, comb, fuel_data) {
    // Thermo
    const tEl = document.getElementById('detail-thermo');
    tEl.innerHTML = `<h4>Thermodynamics</h4>
        <div class="detail-row"><span class="detail-label">Heat Required (Q)</span> <span class="detail-val">${(thermo.Q_required/1000).toFixed(2)} kW</span></div>
        <div class="detail-row"><span class="detail-label">Air-Fuel Ratio</span> <span class="detail-val">${thermo.afr.toFixed(2)}</span></div>
        <div class="detail-row"><span class="detail-label">Stoichiometric AFR</span> <span class="detail-val">${thermo.afr_stoich.toFixed(2)}</span></div>
        <div class="detail-row"><span class="detail-label">Equivalence Ratio</span> <span class="detail-val">${thermo.equivalence_ratio.toFixed(2)}</span></div>
        <div class="detail-row"><span class="detail-label">Exit Temperature (Actual)</span> <span class="detail-val">${thermo.T_exit_actual.toFixed(2)} K</span></div>
    `;

    // Flow
    const fEl = document.getElementById('detail-flow');
    fEl.innerHTML = `<h4>Flow Analysis</h4>
        <div class="detail-row"><span class="detail-label">Inlet Area</span> <span class="detail-val">${(flow.A_inlet*1e4).toFixed(2)} cm²</span></div>
        <div class="detail-row"><span class="detail-label">Air Velocity</span> <span class="detail-val">${flow.V_air.toFixed(2)} m/s</span></div>
        <div class="detail-row"><span class="detail-label">Reynolds Number</span> <span class="detail-val">${flow.Re.toExponential(2)}</span></div>
        <div class="detail-row"><span class="detail-label">Flow Regime</span> <span class="detail-val">${flow.Re < 2300 ? 'Laminar' : flow.Re < 4000 ? 'Transition' : 'Turbulent'}</span></div>
    `;

    // Comb
    const cEl = document.getElementById('detail-combustion');
    cEl.innerHTML = `<h4>Primary Zone Combusion</h4>
        <div class="detail-row"><span class="detail-label">Primary Air Mass</span> <span class="detail-val">${comb.m_air_primary.toFixed(4)} kg/s</span></div>
        <div class="detail-row"><span class="detail-label">Secondary / Dilution Air</span> <span class="detail-val">${comb.m_air_secondary.toFixed(4)} kg/s</span></div>
        <div class="detail-row"><span class="detail-label">Primary Zone Φ</span> <span class="detail-val">${comb.phi_primary.toFixed(3)}</span></div>
        <div class="detail-row"><span class="detail-label">Combustion Feasible?</span> <span class="detail-val">${comb.combustion_feasible ? 'YES' : 'NO'}</span></div>
    `;

    // Injector
    const iEl = document.getElementById('detail-injector');
    iEl.innerHTML = `<h4>Injector Design</h4>
        <div class="detail-row"><span class="detail-label">Nozzle Area</span> <span class="detail-val">${(injector.A_nozzle*1e6).toFixed(4)} mm²</span></div>
        <div class="detail-row"><span class="detail-label">Injection Velocity</span> <span class="detail-val">${injector.V_injection.toFixed(2)} m/s</span></div>
        <div class="detail-row"><span class="detail-label">Pressure Drop (ΔP)</span> <span class="detail-val">${injector.delta_P_bar.toFixed(3)} bar</span></div>
        ${injector.We ? `<div class="detail-row"><span class="detail-label">Weber Number (We)</span> <span class="detail-val">${injector.We.toFixed(2)}</span></div>` : ''}
        <div class="detail-row"><span class="detail-label">Spray Regime</span> <span class="detail-val">${injector.spray_regime}</span></div>
    `;

    // Orifice
    const oEl = document.getElementById('detail-orifice');
    oEl.innerHTML = `<h4>Experimental Orifice</h4>
        <div class="detail-row"><span class="detail-label">Mass Discharged</span> <span class="detail-val">${(orifice.m_discharged*1000).toFixed(2)} g</span></div>
        <div class="detail-row"><span class="detail-label">Avg Mass Flow</span> <span class="detail-val">${(orifice.m_avg*1000).toFixed(2)} g/s</span></div>
        <div class="detail-row"><span class="detail-label">Avg Pressure Drop</span> <span class="detail-val">${(orifice.delta_P_avg/1e3).toFixed(2)} kPa</span></div>
        <div class="detail-row"><span class="detail-label">Orifice Diameter</span> <span class="detail-val">${orifice.d_orifice_mm.toFixed(3)} mm</span></div>
        <div class="detail-row"><span class="detail-label">Mach Number</span> <span class="detail-val">${orifice.mach.toFixed(3)}</span></div>
        ${orifice.mach >= 1.0 ? `<div class="detail-msg danger">WARNING: Choked flow expected.</div>` : ''}
    `;
}
