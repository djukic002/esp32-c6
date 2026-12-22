const pool = require("../db");

async function saveSensorReading(sensor) {
    const { temperature, humidity, pressure } = sensor;

    const query = `
        INSERT INTO sensor_readings (
            temperature,
            humidity,
            pressure
        )
        VALUES ($1, $2, $3)
        RETURNING *;
    `;

    const values = [
        temperature,
        humidity,
        pressure
    ];

    const result = await pool.query(query, values);

    return result.rows[0];
}

module.exports = {
    saveSensorReading
};
