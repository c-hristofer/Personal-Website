import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

function WorkoutDataChart({ data, series }) {
  return (
    <ResponsiveContainer width="100%" height={360}>
      <LineChart data={data}>
        <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
        <XAxis
          dataKey="label"
          stroke="var(--color-muted)"
          tickLine={false}
          axisLine={{ stroke: 'var(--color-border)' }}
        />
        <YAxis
          stroke="var(--color-muted)"
          tickLine={false}
          axisLine={{ stroke: 'var(--color-border)' }}
          domain={['auto', 'auto']}
          allowDecimals
        />
        <Tooltip
          contentStyle={{
            background: 'var(--color-surface)',
            borderColor: 'var(--color-border)',
            borderRadius: 'var(--radius-md)',
          }}
          labelStyle={{ color: 'var(--color-muted)' }}
        />
        <Legend />
        {series.map((item) => (
          <Line
            key={item.id}
            type="monotone"
            dataKey={item.id}
            name={item.name}
            stroke={item.color}
            strokeWidth={2}
            dot={false}
            connectNulls
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export default WorkoutDataChart;
